//! Offline confinement witnesses for recursive SFTP directory downloads.
//!
//! An in-memory SFTP server plays a hostile remote: it lists names chosen to
//! escape the destination, links, and directories that resolve elsewhere. It
//! answers every unknown path as a regular file, so a missing client check
//! turns into a write rather than an incidental lookup failure.

use std::collections::HashMap;
use std::future::ready;
use std::path::Path;
use std::sync::Arc;

use parking_lot::Mutex;
use russh_sftp::protocol::{
    Attrs, Data, File, FileAttributes, Handle, Name, OpenFlags, Status, StatusCode, Version,
};

use tokio::sync::watch;

use super::super::{TransportError, directory_download};
use crate::runtime;

const ROOT: &str = "/srv/root";
const PAYLOAD: &[u8] = b"remote bytes";

#[derive(Clone)]
enum Node {
    Dir {
        children: Vec<String>,
        /// What `realpath` reports, when it is not the path itself.
        resolves_to: Option<String>,
    },
    File(Vec<u8>),
    Link(String),
}

#[derive(Default)]
struct Remote {
    nodes: Mutex<HashMap<String, Node>>,
    /// Every path the client opened for reading.
    opened: Mutex<Vec<String>>,
    /// Every directory the client listed.
    listed: Mutex<Vec<String>>,
}

fn dir(children: &[&str]) -> Node {
    Node::Dir {
        children: children.iter().map(|name| (*name).to_owned()).collect(),
        resolves_to: None,
    }
}

fn attributes(node: &Node) -> FileAttributes {
    let (permissions, size) = match node {
        Node::Dir { .. } => (0o040_755, 0),
        Node::File(bytes) => (0o100_644, bytes.len() as u64),
        Node::Link(_) => (0o120_777, 0),
    };
    FileAttributes {
        size: Some(size),
        permissions: Some(permissions),
        mtime: Some(1),
        atime: Some(1),
        ..Default::default()
    }
}

impl Remote {
    fn new(nodes: impl IntoIterator<Item = (String, Node)>) -> Arc<Self> {
        let remote = Self::default();
        remote.nodes.lock().extend(nodes);
        Arc::new(remote)
    }

    /// The node at `path` without following a final link. Unknown paths are
    /// regular files, so only the client's own checks keep it confined.
    fn lstat(&self, path: &str) -> Node {
        self.nodes
            .lock()
            .get(path)
            .cloned()
            .unwrap_or_else(|| Node::File(PAYLOAD.to_vec()))
    }

    fn stat(&self, path: &str) -> Node {
        match self.lstat(path) {
            Node::Link(target) => self.stat(&target),
            node => node,
        }
    }

    fn realpath(&self, path: &str) -> String {
        match self.lstat(path) {
            Node::Link(target) => self.realpath(&target),
            Node::Dir {
                resolves_to: Some(resolved),
                ..
            } => resolved,
            _ => path.to_owned(),
        }
    }

    async fn download(
        self: &Arc<Self>,
        remote: &str,
        local: &Path,
    ) -> Result<String, TransportError> {
        let (client, server) = tokio::io::duplex(64 * 1024);
        let handler = Server {
            remote: self.clone(),
            listings: HashMap::new(),
        };
        tokio::spawn(russh_sftp::server::run(server, handler));
        let sftp = Arc::new(russh_sftp::client::SftpSession::new(client).await?);
        // A dropped sender reads as cancellation; keep it for the whole call.
        let (_cancel, cancelled) = watch::channel(false);
        let local = local.to_str().expect("temporary paths are UTF-8");
        directory_download::download(sftp, remote, local, cancelled, Arc::new(|_, _| {})).await
    }
}

struct Server {
    remote: Arc<Remote>,
    /// Open directory handles and whether their entries were already sent.
    listings: HashMap<String, bool>,
}

fn ok(id: u32) -> Status {
    Status {
        id,
        status_code: StatusCode::Ok,
        error_message: String::new(),
        language_tag: String::new(),
    }
}

impl russh_sftp::server::Handler for Server {
    type Error = StatusCode;

    fn unimplemented(&self) -> Self::Error {
        StatusCode::OpUnsupported
    }

    fn init(
        &mut self,
        _version: u32,
        _extensions: HashMap<String, String>,
    ) -> impl Future<Output = Result<Version, Self::Error>> {
        ready(Ok(Version::new()))
    }

    fn realpath(
        &mut self,
        id: u32,
        path: String,
    ) -> impl Future<Output = Result<Name, Self::Error>> {
        ready(Ok(Name {
            id,
            files: vec![File::dummy(self.remote.realpath(&path))],
        }))
    }

    fn lstat(&mut self, id: u32, path: String) -> impl Future<Output = Result<Attrs, Self::Error>> {
        ready(Ok(Attrs {
            id,
            attrs: attributes(&self.remote.lstat(&path)),
        }))
    }

    fn stat(&mut self, id: u32, path: String) -> impl Future<Output = Result<Attrs, Self::Error>> {
        ready(Ok(Attrs {
            id,
            attrs: attributes(&self.remote.stat(&path)),
        }))
    }

    fn fstat(
        &mut self,
        id: u32,
        handle: String,
    ) -> impl Future<Output = Result<Attrs, Self::Error>> {
        self.stat(id, handle)
    }

    fn opendir(
        &mut self,
        id: u32,
        path: String,
    ) -> impl Future<Output = Result<Handle, Self::Error>> {
        self.remote.listed.lock().push(path.clone());
        if !matches!(self.remote.stat(&path), Node::Dir { .. }) {
            return ready(Err(StatusCode::NoSuchFile));
        }
        self.listings.insert(path.clone(), false);
        ready(Ok(Handle { id, handle: path }))
    }

    fn readdir(
        &mut self,
        id: u32,
        handle: String,
    ) -> impl Future<Output = Result<Name, Self::Error>> {
        let Some(sent) = self.listings.get_mut(&handle) else {
            return ready(Err(StatusCode::Failure));
        };
        if std::mem::replace(sent, true) {
            return ready(Err(StatusCode::Eof));
        }
        let Node::Dir { children, .. } = self.remote.stat(&handle) else {
            return ready(Err(StatusCode::Failure));
        };
        // Attributes in a listing are advisory; the client must re-check.
        let files = children
            .into_iter()
            .map(|name| File::new(name, attributes(&Node::File(PAYLOAD.to_vec()))))
            .collect();
        ready(Ok(Name { id, files }))
    }

    fn open(
        &mut self,
        id: u32,
        filename: String,
        _flags: OpenFlags,
        _attrs: FileAttributes,
    ) -> impl Future<Output = Result<Handle, Self::Error>> {
        self.remote.opened.lock().push(filename.clone());
        ready(Ok(Handle {
            id,
            handle: filename,
        }))
    }

    fn read(
        &mut self,
        id: u32,
        handle: String,
        offset: u64,
        len: u32,
    ) -> impl Future<Output = Result<Data, Self::Error>> {
        let Node::File(bytes) = self.remote.stat(&handle) else {
            return ready(Err(StatusCode::Failure));
        };
        let Ok(start) = usize::try_from(offset) else {
            return ready(Err(StatusCode::Failure));
        };
        if start >= bytes.len() {
            return ready(Err(StatusCode::Eof));
        }
        let end = bytes.len().min(start + len as usize);
        ready(Ok(Data {
            id,
            data: bytes[start..end].to_vec(),
        }))
    }

    fn close(
        &mut self,
        id: u32,
        handle: String,
    ) -> impl Future<Output = Result<Status, Self::Error>> {
        self.listings.remove(&handle);
        ready(Ok(ok(id)))
    }
}

/// Every path under `root`, relative and sorted, without following links.
fn local_tree(root: &Path) -> Vec<String> {
    fn walk(root: &Path, directory: &Path, found: &mut Vec<String>) {
        let Ok(entries) = std::fs::read_dir(directory) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            found.push(
                path.strip_prefix(root)
                    .unwrap_or(&path)
                    .to_string_lossy()
                    .into_owned(),
            );
            if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                walk(root, &path, found);
            }
        }
    }
    let mut found = Vec::new();
    walk(root, root, &mut found);
    found.sort();
    found
}

struct Sandbox {
    _directory: tempfile::TempDir,
    /// The download destination; it does not exist beforehand.
    destination: std::path::PathBuf,
    /// A sibling that hostile names aim at. It must stay empty.
    outside: std::path::PathBuf,
}

impl Sandbox {
    fn new() -> Result<Self, Box<dyn std::error::Error>> {
        let directory = tempfile::tempdir()?;
        let outside = directory.path().join("outside");
        std::fs::create_dir(&outside)?;
        Ok(Self {
            destination: directory.path().join("download"),
            outside,
            _directory: directory,
        })
    }

    fn parent_entries(&self) -> Vec<String> {
        let parent = self.outside.parent().unwrap_or(&self.outside);
        let mut names: Vec<_> = std::fs::read_dir(parent)
            .map(|entries| {
                entries
                    .flatten()
                    .map(|entry| entry.file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();
        names.sort();
        names
    }

    /// Nothing escaped: the parent holds only the two known entries, the
    /// decoy stays empty and a failed download left no partial tree.
    fn assert_confined_failure(&self, case: &str) {
        assert_eq!(local_tree(&self.outside), Vec::<String>::new(), "{case}");
        assert_eq!(self.parent_entries(), ["outside"], "{case}");
    }
}

#[test]
fn directory_download_refuses_entry_names_that_could_leave_the_destination()
-> Result<(), Box<dyn std::error::Error>> {
    runtime()?.block_on(async {
        for hostile in [
            Some("../escape"),
            Some("../outside/planted"),
            Some("nested/../../escape"),
            Some("..\\outside\\planted"),
            Some("evil\0name"),
            Some("line\nbreak"),
            Some(""),
            // An absolute name aimed at the decoy directory.
            None,
        ] {
            let sandbox = Sandbox::new()?;
            let absolute = format!("{}/planted", sandbox.outside.display());
            let name = hostile.unwrap_or(&absolute);
            // A real file precedes the hostile entry, so the refusal also
            // proves the partial tree is removed.
            let remote = Remote::new([(ROOT.to_owned(), dir(&["ok.txt", name]))]);
            let result = remote.download(ROOT, &sandbox.destination).await;
            assert!(
                matches!(&result, Err(TransportError::InvalidRequest(_))),
                "{name:?}: {result:?}"
            );
            assert_eq!(
                *remote.opened.lock(),
                [format!("{ROOT}/ok.txt")],
                "{name:?}"
            );
            sandbox.assert_confined_failure(&format!("{name:?}"));
        }
        Ok(())
    })
}

/// A case name, the remote root to download, and the remote tree.
type Case = (&'static str, &'static str, Vec<(String, Node)>);

#[test]
fn directory_download_never_follows_remote_links_or_escaping_directories()
-> Result<(), Box<dyn std::error::Error>> {
    runtime()?.block_on(async {
        let secret = Node::File(b"outside the selected tree".to_vec());
        let cases: Vec<Case> = vec![
            (
                "child link to a directory",
                ROOT,
                vec![
                    (ROOT.into(), dir(&["link"])),
                    (format!("{ROOT}/link"), Node::Link("/srv/private".into())),
                    ("/srv/private".into(), dir(&["secret"])),
                    ("/srv/private/secret".into(), secret.clone()),
                ],
            ),
            (
                "child link to a file",
                ROOT,
                vec![
                    (ROOT.into(), dir(&["link"])),
                    (
                        format!("{ROOT}/link"),
                        Node::Link("/srv/private/secret".into()),
                    ),
                    ("/srv/private/secret".into(), secret.clone()),
                ],
            ),
            (
                "directory that resolves outside the root",
                ROOT,
                vec![
                    (ROOT.into(), dir(&["sub"])),
                    (
                        format!("{ROOT}/sub"),
                        Node::Dir {
                            children: vec!["secret".into()],
                            resolves_to: Some("/srv/private".into()),
                        },
                    ),
                    (format!("{ROOT}/sub/secret"), secret.clone()),
                ],
            ),
            (
                "directory that resolves to a sibling sharing the root's prefix",
                ROOT,
                vec![
                    (ROOT.into(), dir(&["sub"])),
                    (
                        format!("{ROOT}/sub"),
                        Node::Dir {
                            children: vec!["secret".into()],
                            resolves_to: Some(format!("{ROOT}-private")),
                        },
                    ),
                    (format!("{ROOT}/sub/secret"), secret.clone()),
                ],
            ),
            (
                "root that is itself a link",
                "/srv/alias",
                vec![
                    ("/srv/alias".into(), Node::Link(ROOT.into())),
                    (ROOT.into(), dir(&["secret"])),
                    (format!("{ROOT}/secret"), secret.clone()),
                ],
            ),
        ];
        for (case, root, nodes) in cases {
            let sandbox = Sandbox::new()?;
            let remote = Remote::new(nodes);
            let result = remote.download(root, &sandbox.destination).await;
            assert!(
                matches!(&result, Err(TransportError::InvalidRequest(_))),
                "{case}: {result:?}"
            );
            assert_eq!(*remote.opened.lock(), Vec::<String>::new(), "{case}");
            assert!(
                !remote
                    .listed
                    .lock()
                    .iter()
                    .any(|path| path.ends_with("/sub") || path.starts_with("/srv/private")),
                "{case}: listed {:?}",
                remote.listed.lock()
            );
            sandbox.assert_confined_failure(case);
        }
        Ok(())
    })
}

#[test]
fn directory_download_refuses_an_existing_or_linked_destination()
-> Result<(), Box<dyn std::error::Error>> {
    runtime()?.block_on(async {
        for linked in [false, true] {
            let sandbox = Sandbox::new()?;
            if linked {
                std::os::unix::fs::symlink(&sandbox.outside, &sandbox.destination)?;
            } else {
                std::fs::create_dir(&sandbox.destination)?;
                std::fs::write(sandbox.destination.join("kept.txt"), b"local")?;
            }
            let remote = Remote::new([(ROOT.to_owned(), dir(&["kept.txt", "new.txt"]))]);
            let result = remote.download(ROOT, &sandbox.destination).await;
            assert!(result.is_err(), "linked={linked}: {result:?}");
            assert_eq!(local_tree(&sandbox.outside), Vec::<String>::new());
            if linked {
                assert!(std::fs::symlink_metadata(&sandbox.destination)?.is_symlink());
            } else {
                // Neither merged into nor removed on failure.
                assert_eq!(local_tree(&sandbox.destination), ["kept.txt"]);
                assert_eq!(
                    std::fs::read(sandbox.destination.join("kept.txt"))?,
                    b"local"
                );
            }
            assert!(remote.opened.lock().is_empty());
        }
        Ok(())
    })
}

#[test]
fn directory_download_keeps_lookalike_and_case_variant_names_inside_the_destination()
-> Result<(), Box<dyn std::error::Error>> {
    // Not separators on Unix: each must arrive as one literal name. This is
    // also the positive control for the refusals above.
    let names = [
        "\u{ff0f}fullwidth-solidus",
        "\u{2215}division-slash",
        "..\u{ff0e}",
        "...",
        ".hidden",
        "Readme",
        "README",
        "caf\u{e9}",
        "cafe\u{301}",
        "\u{202e}txt.exe",
    ];
    runtime()?.block_on(async {
        let sandbox = Sandbox::new()?;
        let mut root = names.to_vec();
        root.push("nested");
        let mut nodes: Vec<(String, Node)> = vec![
            (ROOT.into(), dir(&root)),
            (format!("{ROOT}/nested"), dir(&["deeper"])),
            (format!("{ROOT}/nested/deeper"), dir(&["leaf.txt"])),
        ];
        for (index, name) in names.iter().enumerate() {
            nodes.push((
                format!("{ROOT}/{name}"),
                Node::File(name.as_bytes().repeat(index + 1)),
            ));
        }
        let remote = Remote::new(nodes);
        let destination = remote.download(ROOT, &sandbox.destination).await?;
        assert_eq!(destination, sandbox.destination.to_string_lossy());
        let mut expected: Vec<String> = names.iter().map(|name| (*name).to_owned()).collect();
        expected.extend([
            "nested".to_owned(),
            "nested/deeper".to_owned(),
            "nested/deeper/leaf.txt".to_owned(),
        ]);
        expected.sort();
        assert_eq!(local_tree(&sandbox.destination), expected);
        for (index, name) in names.iter().enumerate() {
            assert_eq!(
                std::fs::read(sandbox.destination.join(name))?,
                name.as_bytes().repeat(index + 1),
                "{name:?}"
            );
        }
        assert_eq!(
            std::fs::read(sandbox.destination.join("nested/deeper/leaf.txt"))?,
            PAYLOAD
        );
        assert_eq!(local_tree(&sandbox.outside), Vec::<String>::new());
        assert_eq!(sandbox.parent_entries(), ["download", "outside"]);
        Ok(())
    })
}
