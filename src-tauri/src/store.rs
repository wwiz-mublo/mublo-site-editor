//! 연결한 사이트 목록(SQLite). 비밀값은 넣지 않는다.

use std::path::Path;

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Site {
    pub id: String,
    /// `https://example.com`
    pub origin: String,
}

pub struct Store(Connection);

impl Store {
    pub fn open(path: &Path) -> AppResult<Self> {
        Self::init(Connection::open(path)?)
    }

    fn init(db: Connection) -> AppResult<Self> {
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS sites (
                id TEXT PRIMARY KEY,
                origin TEXT NOT NULL UNIQUE,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );",
        )?;
        // 0.3.0 까지의 자료에는 순서가 없다. 모두 0 이면 전처럼 주소순으로 보인다.
        if !db.column_exists(None, "sites", "position")? {
            db.execute_batch("ALTER TABLE sites ADD COLUMN position INTEGER NOT NULL DEFAULT 0;")?;
        }
        Ok(Self(db))
    }

    pub fn sites(&self) -> AppResult<Vec<Site>> {
        let mut query = self.0.prepare("SELECT id, origin FROM sites ORDER BY position, origin")?;
        let rows = query.query_map([], |row| Ok(Site { id: row.get(0)?, origin: row.get(1)? }))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub fn site(&self, id: &str) -> AppResult<Site> {
        self.0
            .query_row("SELECT id, origin FROM sites WHERE id = ?", [id], |row| Ok(Site { id: row.get(0)?, origin: row.get(1)? }))
            .optional()?
            .ok_or_else(|| AppError::new("SITE_NOT_FOUND", "목록에 없는 사이트입니다."))
    }

    pub fn id_of(&self, origin: &str) -> AppResult<Option<String>> {
        Ok(self.0.query_row("SELECT id FROM sites WHERE origin = ?", [origin], |row| row.get(0)).optional()?)
    }

    /// 맨 끝에 넣는다. 이미 있는 사이트면 그대로 둔다.
    pub fn add(&self, site: &Site) -> AppResult<()> {
        self.0.execute(
            "INSERT INTO sites (id, origin, position) VALUES (?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM sites)) ON CONFLICT (id) DO NOTHING",
            params![site.id, site.origin],
        )?;
        Ok(())
    }

    /// 목록 순서를 `ids` 순서로 바꾼다.
    pub fn reorder(&self, ids: &[String]) -> AppResult<()> {
        let change = self.0.unchecked_transaction()?;
        for (index, id) in ids.iter().enumerate() {
            change.execute("UPDATE sites SET position = ? WHERE id = ?", params![index as i64 + 1, id])?;
        }
        Ok(change.commit()?)
    }

    pub fn remove(&self, id: &str) -> AppResult<()> {
        self.0.execute("DELETE FROM sites WHERE id = ?", [id])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_one_row_per_site() {
        let store = Store::init(Connection::open_in_memory().unwrap()).unwrap();
        let site = Site { id: "1".into(), origin: "https://a.example".into() };
        store.add(&site).unwrap();
        store.add(&site).unwrap();
        assert_eq!(store.sites().unwrap(), vec![site.clone()]);
        assert_eq!(store.id_of("https://a.example").unwrap().as_deref(), Some("1"));
        assert_eq!(store.site("1").unwrap(), site);
        assert!(store.add(&Site { id: "2".into(), origin: "https://a.example".into() }).is_err());

        store.remove("1").unwrap();
        assert_eq!(store.site("1").unwrap_err().code, "SITE_NOT_FOUND");
    }

    #[test]
    fn keeps_the_chosen_order() {
        let ids = |store: &Store| store.sites().unwrap().into_iter().map(|s| s.id).collect::<Vec<_>>();
        // 순서가 없던 0.3.0 의 자료
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE sites (id TEXT PRIMARY KEY, origin TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
             INSERT INTO sites (id, origin) VALUES ('c', 'https://c.example'), ('b', 'https://b.example');",
        )
        .unwrap();
        let store = Store::init(db).unwrap();
        assert_eq!(ids(&store), ["b", "c"]);

        store.add(&Site { id: "a".into(), origin: "https://a.example".into() }).unwrap();
        assert_eq!(ids(&store), ["b", "c", "a"]);

        store.reorder(&["c".into(), "a".into(), "b".into()]).unwrap();
        let store = Store::init(store.0).unwrap();
        assert_eq!(ids(&store), ["c", "a", "b"]);

        store.add(&Site { id: "0".into(), origin: "https://0.example".into() }).unwrap();
        assert_eq!(ids(&store), ["c", "a", "b", "0"]);
    }
}
