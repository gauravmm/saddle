#![allow(clippy::unwrap_used, reason = "test assertions")]
use super::*;

fn entry(key: &str, value: Option<&str>) -> AppStorageEntry {
    AppStorageEntry {
        key: key.into(),
        value: value.map(str::to_owned),
    }
}
fn store(path: &Path) -> Store {
    Store::open(path, crate::runtime().unwrap()).unwrap()
}
const TRUST: &str = "herdr.known-hosts.v1";
const DRAFT: &str = "whip.terminal.composers.v1.host";

#[test]
fn initialization_failure_reaches_storage_operations_and_bootstrap_can_retry() {
    let database = DATABASE.get_or_init(|| Mutex::new(None));
    assert!(matches!(
        super::database(),
        Err(AppStorageError::Unavailable(message))
            if message == "private application data directory is not configured"
    ));

    let cause = "failed to spawn application storage worker: resource temporarily unavailable";
    *database.lock() = Some(Err(AppStorageError::Unavailable(cause.into())));
    let runtime = crate::runtime().unwrap();
    runtime.block_on(async {
        for _ in 0..2 {
            let errors = [
                app_data_migration_complete().await.unwrap_err(),
                import_legacy_app_data(Vec::new()).await.unwrap_err(),
                read_app_data(vec![TRUST.into()]).await.unwrap_err(),
                write_app_data(vec![entry(TRUST, Some("[]"))])
                    .await
                    .unwrap_err(),
            ];
            for error in errors {
                assert!(matches!(error, AppStorageError::Unavailable(message) if message == cause));
            }
        }
    });

    let dir = tempfile::tempdir().unwrap();
    let directory = std::ffi::CString::new(dir.path().to_str().unwrap()).unwrap();
    // SAFETY: The private directory string remains live throughout bootstrap.
    unsafe { whip_set_app_data_directory(directory.as_ptr()) };
    assert!(!runtime.block_on(app_data_migration_complete()).unwrap());
    runtime
        .block_on(import_legacy_app_data(vec![entry(TRUST, Some("[]"))]))
        .unwrap();
    assert_eq!(
        runtime.block_on(read_app_data(vec![TRUST.into()])).unwrap(),
        vec![entry(TRUST, Some("[]"))]
    );
    *database.lock() = None;
}

#[test]
fn launcher_cache_is_local_and_keeps_hosts_separate() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("app.db");
    let mut database = store(&path);
    let key = "whip.launcher.v1.choice.laptop";
    let choice = entry(key, Some("pi"));
    assert!(database.write(vec![choice.clone()], true).is_err());
    database.write(Vec::new(), true).unwrap();
    database.write(vec![choice.clone()], false).unwrap();
    drop(database);
    let other = "whip.launcher.v1.choice.desktop";
    assert_eq!(
        store(&path).read(vec![key.into(), other.into()]).unwrap(),
        vec![choice, entry(other, None)]
    );
}

#[test]
fn the_terminal_input_mode_survives_a_reopen_but_is_never_imported() {
    const INPUT: &str = "whip.terminal.input.v1";
    let mode = entry(
        INPUT,
        Some(r#"{"mode":"compose","lastOpenMode":"compose"}"#),
    );
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("app.db");
    let mut database = store(&path);
    assert!(matches!(
        database.write(vec![mode.clone()], true),
        Err(AppStorageError::InvalidEntry(key)) if key == INPUT
    ));
    database.write(Vec::new(), true).unwrap();
    database.write(vec![mode.clone()], false).unwrap();
    drop(database);
    assert_eq!(store(&path).read(vec![INPUT.into()]).unwrap(), vec![mode]);
}

#[test]
fn creation_import_reopen_and_committed_observer() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("app.db");
    let mut db = store(&path);
    assert!(!db.migrated().unwrap());
    assert!(matches!(
        db.read(vec![TRUST.into()]),
        Err(AppStorageError::MigrationRequired)
    ));
    assert!(matches!(
        db.write(vec![entry(TRUST, Some("[]"))], false),
        Err(AppStorageError::MigrationRequired)
    ));
    let imported = vec![
        entry(TRUST, Some("[{\"publicKey\":\"original-trust\"}]")),
        entry(DRAFT, Some("{\"text\":\"draft\"}")),
    ];
    db.write(imported.clone(), true).unwrap();
    // A separate handle sees the receipt and every value after acknowledgement.
    let observer = store(&path);
    assert!(observer.migrated().unwrap());
    assert_eq!(
        observer.read(vec![TRUST.into(), DRAFT.into()]).unwrap(),
        imported
    );
    drop(observer);
    drop(db);
    let reopened = store(&path);
    assert!(reopened.migrated().unwrap());
    assert_eq!(
        reopened.read(vec![TRUST.into(), DRAFT.into()]).unwrap(),
        imported
    );
}

#[test]
fn lost_import_ack_never_overwrites_changes_or_resurrects_deletions() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("app.db");
    let mut db = store(&path);
    let old = vec![entry(TRUST, Some("old")), entry(DRAFT, Some("old draft"))];
    db.write(old.clone(), true).unwrap();
    db.write(vec![entry(TRUST, Some("new")), entry(DRAFT, None)], false)
        .unwrap();
    drop(db);
    let mut reopened = store(&path);
    reopened.write(old, true).unwrap();
    assert_eq!(
        reopened.read(vec![TRUST.into(), DRAFT.into()]).unwrap(),
        vec![entry(TRUST, Some("new")), entry(DRAFT, None)]
    );
}

#[test]
fn opening_scrubs_only_retired_voice_transcripts_and_never_accepts_them_again() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("app.db");
    let mut db = store(&path);
    db.write(
        vec![entry(TRUST, Some("trust")), entry(DRAFT, Some("draft"))],
        true,
    )
    .unwrap();
    // Older builds wrote these rows directly; current validation refuses them.
    for key in RETIRED_VOICE_TRANSCRIPT_KEYS {
        db.runtime
            .block_on(db.connection.execute(
                "INSERT INTO app_values (key, value, updated_at) VALUES (?1, 'transcript', 0)",
                [key],
            ))
            .unwrap();
    }
    drop(db);
    let stored = |db: &Store| -> Vec<String> {
        db.runtime.block_on(async {
            let mut rows = db
                .connection
                .query("SELECT key FROM app_values ORDER BY key", ())
                .await
                .unwrap();
            let mut keys = Vec::new();
            while let Some(row) = rows.next().await.unwrap() {
                keys.push(row.get::<String>(0).unwrap());
            }
            keys
        })
    };
    // Reopening again is a harmless no-op.
    for _ in 0..2 {
        let db = store(&path);
        assert_eq!(stored(&db), [TRUST, DRAFT]);
        assert!(db.migrated().unwrap());
        drop(db);
    }
    let mut db = store(&path);
    let mut fresh = store(&dir.path().join("fresh.db"));
    for key in RETIRED_VOICE_TRANSCRIPT_KEYS {
        assert!(super::select_legacy_app_data_keys(vec![key.into()]).is_empty());
        for (db, importing) in [(&mut db, false), (&mut fresh, true)] {
            assert!(matches!(
                db.write(vec![entry(key, Some("transcript"))], importing),
                Err(AppStorageError::InvalidEntry(_))
            ));
        }
    }
}

#[test]
fn failed_import_rolls_back_values_and_receipt_and_can_retry() {
    let dir = tempfile::tempdir().unwrap();
    let mut db = store(&dir.path().join("app.db"));
    // Inject an actual SQL constraint failure after the first admitted row.
    db.runtime.block_on(db.connection.execute_batch("DROP TABLE app_values;
        CREATE TABLE app_values (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL CHECK(value != 'fail'), updated_at INTEGER NOT NULL);")).unwrap();
    assert!(
        db.write(
            vec![entry(TRUST, Some("trust")), entry(DRAFT, Some("fail"))],
            true
        )
        .is_err()
    );
    assert!(!db.migrated().unwrap());
    let count: i64 = db.runtime.block_on(async {
        db.connection
            .query("SELECT count(*) FROM app_values", ())
            .await
            .unwrap()
            .next()
            .await
            .unwrap()
            .unwrap()
            .get(0)
            .unwrap()
    });
    assert_eq!(count, 0);
    db.write(
        vec![entry(TRUST, Some("trust")), entry(DRAFT, Some("draft"))],
        true,
    )
    .unwrap();
    assert!(
        db.write(
            vec![entry(TRUST, Some("changed")), entry(DRAFT, Some("fail"))],
            false
        )
        .is_err()
    );
    assert_eq!(
        db.read(vec![TRUST.into()]).unwrap(),
        vec![entry(TRUST, Some("trust"))]
    );
}

#[test]
fn corrupt_and_future_databases_are_preserved() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("corrupt.db");
    let contents = b"not a database, retain it for recovery";
    std::fs::write(&path, contents).unwrap();
    assert!(Store::open(&path, crate::runtime().unwrap()).is_err());
    assert_eq!(std::fs::read(&path).unwrap(), contents);
    let path = dir.path().join("future.db");
    let mut db = store(&path);
    db.write(vec![entry(TRUST, Some("trust"))], true).unwrap();
    db.runtime
        .block_on(db.connection.execute("PRAGMA user_version = 99", ()))
        .unwrap();
    drop(db);
    assert!(matches!(
        Store::open(&path, crate::runtime().unwrap()),
        Err(AppStorageError::Incompatible)
    ));
    // An older binary must not wipe a newer version's trust database.
    let runtime = crate::runtime().unwrap();
    runtime.block_on(async {
        let db = turso::Builder::new_local(path.to_str().unwrap())
            .build()
            .await
            .unwrap();
        let conn = db.connect().unwrap();
        let mut rows = conn
            .query("SELECT value FROM app_values WHERE key = ?1", [TRUST])
            .await
            .unwrap();
        assert_eq!(
            rows.next()
                .await
                .unwrap()
                .unwrap()
                .get::<String>(0)
                .unwrap(),
            "trust"
        );
        drop(rows);
        drop(conn);
        drop(db);
    });
}

#[test]
fn direct_old_version_import_and_metadata_credential_guard() {
    let dir = tempfile::tempdir().unwrap();
    let mut db = store(&dir.path().join("app.db"));
    let old = vec![
        entry(
            "herdr.connection.v1",
            Some(r#"{"host":"old.example","username":"me","rememberCredentials":true}"#),
        ),
        entry(
            "herdr.device.preferences.v1",
            Some(r#"{"alertsEnabled":false}"#),
        ),
        entry(
            "herdr.credential.backups.v1",
            Some(r#"{"host":"v1.iv.ciphertext"}"#),
        ),
        entry(
            "whip.remote-content-progress.v1:host:%2Fvideo",
            Some("snapshot"),
        ),
    ];
    db.write(old.clone(), true).unwrap();
    assert_eq!(
        db.read(old.iter().map(|e| e.key.clone()).collect())
            .unwrap(),
        old
    );
    assert!(
        db.write(
            vec![entry(
                "herdr.hosts.v2",
                Some(r#"[{"secret":"plaintext private key"}]"#)
            )],
            false
        )
        .is_err()
    );
    assert!(
        db.write(
            vec![entry(
                "herdr.global-ssh-keys.v1",
                Some(r#"[{"passphrase":"plaintext"}]"#)
            )],
            false
        )
        .is_err()
    );
    for (key, value) in [
        (
            "whip.credentials.transactions.v1",
            r#"{"pending":{"secret":"private"}}"#,
        ),
        ("herdr.hosts.v2", r#"[{"tailcatPrivateKey":"private"}]"#),
        ("herdr.hosts.v2", r#"[{"tailcatAddress":"private"}]"#),
    ] {
        assert!(matches!(
            db.write(vec![entry(key, Some(value))], false),
            Err(AppStorageError::InvalidEntry(rejected)) if rejected == key
        ));
    }
    assert_eq!(
        db.read(vec!["herdr.hosts.v2".into()]).unwrap(),
        vec![entry("herdr.hosts.v2", None)]
    );
    assert_eq!(
        db.read(vec!["whip.credentials.transactions.v1".into()])
            .unwrap(),
        vec![entry("whip.credentials.transactions.v1", None)]
    );
    assert_eq!(
        select_legacy_app_data_keys(vec![TRUST.into(), "unrelated.library".into(), DRAFT.into()]),
        vec![TRUST, DRAFT]
    );
    drop(db);
}

#[test]
fn legacy_import_leaves_retired_tailcat_fields_behind_and_keeps_everything_else() {
    const HOSTS: &str = "herdr.hosts.v2";
    const LEGACY: &str = "herdr.connection.v1";
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("app.db");
    let mut db = store(&path);
    // Spacing shows that a value without the fields is not re-encoded.
    let untouched = r#"{ "host": "old.example", "tailcatEnabled": true }"#;
    db.write(
        vec![
            entry(
                HOSTS,
                Some(
                    r#"[{"id":"a","host":"a.example","tailcatEnabled":true,"tailcatPrivateKey":"privkey:x","tailcatAddress":"tc-x"},{"id":"b","host":"b.example","nested":{"tailcatAddress":"tc-y","kept":1}}]"#,
                ),
            ),
            entry(LEGACY, Some(untouched)),
            entry(TRUST, Some("trust")),
            entry(DRAFT, Some("tailcatPrivateKey is only a word here")),
        ],
        true,
    )
    .unwrap();
    drop(db);
    let mut db = store(&path);
    assert!(db.migrated().unwrap());
    let stored = db
        .read(vec![
            HOSTS.into(),
            LEGACY.into(),
            TRUST.into(),
            DRAFT.into(),
        ])
        .unwrap();
    let hosts: serde_json::Value =
        serde_json::from_str(stored[0].value.as_deref().unwrap()).unwrap();
    assert_eq!(
        hosts,
        serde_json::json!([
            {"id": "a", "host": "a.example", "tailcatEnabled": true},
            {"id": "b", "host": "b.example", "nested": {"kept": 1}},
        ])
    );
    assert_eq!(
        stored[1..],
        [
            entry(LEGACY, Some(untouched)),
            entry(TRUST, Some("trust")),
            entry(DRAFT, Some("tailcatPrivateKey is only a word here")),
        ]
    );
    // The imported record stays editable under the restored write guard.
    db.write(vec![stored[0].clone()], false).unwrap();
    drop(db);

    // Other plaintext credentials still fail the whole import, with no receipt.
    let mut fresh = store(&dir.path().join("fresh.db"));
    assert!(matches!(
        fresh.write(
            vec![entry(
                HOSTS,
                Some(r#"[{"tailcatAddress":"tc-x","secret":"plaintext"}]"#)
            )],
            true,
        ),
        Err(AppStorageError::InvalidEntry(_))
    ));
    assert!(!fresh.migrated().unwrap());
    drop(fresh);
}

#[test]
fn concurrent_worker_transactions_are_atomic_and_survive_reopen() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("app.db");
    let database = AppDatabase::open(path.clone()).unwrap();
    let runtime = crate::runtime().unwrap();
    runtime
        .block_on(database.request(|db| db.write(Vec::new(), true)))
        .unwrap();
    let threads: Vec<_> = (0..16)
        .map(|n| {
            let database = database.clone();
            std::thread::spawn(move || {
                runtime
                    .block_on(database.request(move |db| {
                        db.write(
                            vec![
                                entry(
                                    &format!("whip.agent.preferences.v1.host{n}"),
                                    Some(&n.to_string()),
                                ),
                                entry(TRUST, Some(&n.to_string())),
                                entry(DRAFT, Some(&n.to_string())),
                            ],
                            false,
                        )
                    }))
                    .unwrap();
            })
        })
        .collect();
    for thread in threads {
        thread.join().unwrap();
    }
    runtime
        .block_on(database.request(|db| {
            let pair = db.read(vec![TRUST.into(), DRAFT.into()])?;
            assert_eq!(pair[0].value, pair[1].value);
            Ok(())
        }))
        .unwrap();
    // Release handles on the owner before opening a new connection.
    let (done, drained) = std::sync::mpsc::channel();
    database
        .sender
        .send(Box::new(move |worker| {
            worker.store = None;
            done.send(()).unwrap();
        }))
        .unwrap();
    drained.recv().unwrap();
    drop(database);
    let reopened = store(&path);
    for n in 0..16 {
        let key = format!("whip.agent.preferences.v1.host{n}");
        assert_eq!(
            reopened.read(vec![key.clone()]).unwrap(),
            vec![entry(&key, Some(&n.to_string()))]
        );
    }
}

#[test]
fn sftp_download_history_and_settings_expansion_survive_database_reopen() {
    const HISTORY: &str = "whip.sftp-downloads.v1";
    const EXPANSION: &str = "whip.downloads.expanded.v1";
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("downloads.db");
    let mut database = store(&path);
    database.write(Vec::new(), true).unwrap();
    let saved = vec![
        entry(
            HISTORY,
            Some(
                r#"[{"id":"download-1","hostId":"host","remotePath":"/archive","phase":"completed","bytesTransferred":134217728,"permission":"provider-bookmark"}]"#,
            ),
        ),
        entry(EXPANSION, Some("true")),
    ];
    database.write(saved.clone(), false).unwrap();
    drop(database);
    assert_eq!(
        store(&path)
            .read(vec![HISTORY.into(), EXPANSION.into()])
            .unwrap(),
        saved
    );
}
