//! Terminal attach and viewer facts, independent of a renderer or transport.
use super::{
    Error,
    generated::{Display, Request, TerminalAttachParams},
    wire::Kind,
};

/// The opaque default colors of a single viewer, independent of the PTY.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Colors {
    bg: u32,
    fg: u32,
    cursor: u32,
}

impl Colors {
    pub fn from_hex(bg: &str, fg: &str, cursor: &str) -> Option<Self> {
        fn rgb(value: &str) -> Option<u32> {
            let hex = value.strip_prefix('#')?;
            if hex.len() != 6 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
                return None;
            }
            u32::from_str_radix(hex, 16).ok()
        }
        Some(Self {
            bg: rgb(bg)?,
            fg: rgb(fg)?,
            cursor: rgb(cursor)?,
        })
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Geometry {
    pub columns: u16,
    pub rows: u16,
    pub cell: [u32; 2],
    pub colors: Option<Colors>,
}
impl Geometry {
    pub fn new(columns: u32, rows: u32, cell: [u32; 2]) -> Result<Self, Error> {
        let columns = u16::try_from(columns)
            .ok()
            .filter(|n| *n > 0)
            .ok_or_else(|| Error::InvalidMessage("terminal columns must be 1..65535".into()))?;
        let rows = u16::try_from(rows)
            .ok()
            .filter(|n| *n > 0)
            .ok_or_else(|| Error::InvalidMessage("terminal rows must be 1..65535".into()))?;
        Ok(Self {
            columns,
            rows,
            cell,
            colors: None,
        })
    }
    pub fn display(self) -> Display {
        Display {
            cell: (self.cell[0] > 0 && self.cell[1] > 0).then_some(self.cell),
            bg: self.colors.map(|c| format!("#{:06x}", c.bg)),
            fg: self.colors.map(|c| format!("#{:06x}", c.fg)),
            cursor: self.colors.map(|c| format!("#{:06x}", c.cursor)),
            extra: std::collections::BTreeMap::default(),
        }
    }
    pub fn attach(self, terminal: String, resumed: bool) -> Request {
        Request::terminal_attach(TerminalAttachParams {
            terminal,
            cols: self.columns,
            rows: self.rows,
            display: Some(self.display()),
            resumed: Some(resumed),
            ..Default::default()
        })
    }
    pub fn facts(self) -> Result<(Kind, Vec<u8>), Error> {
        Ok((Kind::Facts, serde_json::to_vec(&self.display())?))
    }
    pub fn updates(self) -> Result<[(Kind, Vec<u8>); 2], Error> {
        let mut resize = self.columns.to_le_bytes().to_vec();
        resize.extend(self.rows.to_le_bytes());
        Ok([(Kind::Resize, resize), self.facts()?])
    }
}
