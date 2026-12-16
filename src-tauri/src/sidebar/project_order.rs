use super::{SidebarState, Store};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ProjectSort {
    #[default]
    Recent,
    Added,
    Name,
    Manual,
}

#[derive(Serialize)]
pub struct ProjectRank {
    added: i64,
    recent: i64,
    manual: i64,
}

pub(crate) fn schema(conn: &Connection) -> rusqlite::Result<()> {
    // A monotonic sequence keeps rapid additions and sends distinct even in the
    // same second. Restoring a hidden project counts as a fresh addition.
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS sidebar_project_order(
             project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
             added INTEGER NOT NULL, recent INTEGER NOT NULL, manual INTEGER NOT NULL);
         CREATE INDEX IF NOT EXISTS sidebar_recent ON sidebar_project_order(recent);",
    )?;
    // Older databases have no project timestamps. Seed only once using insertion
    // order and the last user input, never the session's background updates.
    if conn
        .prepare(
            "SELECT 1 FROM projects p WHERE NOT EXISTS (
                SELECT 1 FROM sidebar_project_order WHERE project_id=p.id)",
        )?
        .exists([])?
    {
        conn.execute_batch(
            "WITH last_input AS (
                 SELECT s.project_id, max(m.seq) AS seq FROM messages m
                 JOIN sessions s ON s.id=m.session_id
                 WHERE m.role='user' AND m.kind='userMessage'
                   AND NOT EXISTS (SELECT 1 FROM linkage_workers w WHERE w.worker_id=s.id)
                 GROUP BY s.project_id
             )
             INSERT INTO sidebar_project_order(project_id,added,recent,manual)
             SELECT p.id,p.rowid,coalesce((SELECT max(rowid) FROM projects)+i.seq,p.rowid),p.rowid
             FROM projects p LEFT JOIN last_input i ON i.project_id=p.id
             WHERE NOT EXISTS (SELECT 1 FROM sidebar_project_order WHERE project_id=p.id);",
        )?;
    }
    Ok(())
}

// Keep visibility and rank changes in the caller's transaction. Reopening a
// project that is already visible must not reset its manual position.
pub(crate) fn show_project(conn: &Connection, id: &str, is_new: bool) -> Result<(), String> {
    if !is_new {
        let restored = conn
            .execute(
                "UPDATE sidebar_items SET removed=0 WHERE kind='project' AND id=?1 AND removed=1",
                [id],
            )
            .map_err(|e| e.to_string())?;
        if restored == 0 {
            return Ok(());
        }
    }
    let next: i64 = conn
        .query_row(
            "SELECT coalesce(max(recent),0)+1 FROM sidebar_project_order",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO sidebar_project_order(project_id,added,recent,manual) VALUES(?1,?2,?2,?2)
         ON CONFLICT(project_id) DO UPDATE SET added=?2,recent=?2,manual=?2",
        params![id, next],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

// Called in the transaction accepting a user submission, before agent startup.
// Queued messages count on enqueue only. Linked workers are autonomous.
pub(crate) fn record_use(conn: &Connection, session: &str) -> Result<(), String> {
    conn.execute(
        "UPDATE sidebar_project_order SET recent=(SELECT max(recent)+1 FROM sidebar_project_order)
         WHERE project_id=(SELECT project_id FROM sessions WHERE id=?1
             AND NOT EXISTS (SELECT 1 FROM linkage_workers WHERE worker_id=?1))",
        [session],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub(super) fn load(conn: &Connection, state: &mut SidebarState) -> Result<(), String> {
    if let Some(mode) = conn
        .query_row(
            "SELECT value FROM settings WHERE key='sidebar_project_sort'",
            [],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
    {
        state.project_sort = serde_json::from_str(&mode).map_err(|e| e.to_string())?;
    }
    let mut stmt = conn
        .prepare(
            "SELECT project_id,added,recent,manual FROM sidebar_project_order
         WHERE project_id NOT IN (SELECT id FROM sidebar_items WHERE kind='project' AND removed=1)",
        )
        .map_err(|e| e.to_string())?;
    state.project_order = stmt
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                ProjectRank {
                    added: r.get(1)?,
                    recent: r.get(2)?,
                    manual: r.get(3)?,
                },
            ))
        })
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<_>>()
        .map_err(|e| e.to_string())?;
    Ok(())
}

impl Store {
    pub(super) fn set_project_sort(
        &self,
        mode: ProjectSort,
        order: Option<Vec<String>>,
    ) -> Result<(), String> {
        let mut conn = self.0.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        if let Some(ids) = order {
            if mode != ProjectSort::Manual || ids.iter().collect::<HashSet<_>>().len() != ids.len()
            {
                return Err("项目顺序无效".into());
            }
            let visible = tx
                .query_row(
                    "SELECT count(*) FROM sidebar_project_order WHERE project_id NOT IN (
                 SELECT id FROM sidebar_items WHERE kind='project' AND removed=1)",
                    [],
                    |r| r.get::<_, usize>(0),
                )
                .map_err(|e| e.to_string())?;
            if visible != ids.len() {
                return Err("项目列表已变化，请刷新后重新排序".into());
            }
            let mut update = tx.prepare(
                "UPDATE sidebar_project_order SET manual=?2 WHERE project_id=?1
                 AND NOT EXISTS (SELECT 1 FROM sidebar_items WHERE kind='project' AND id=?1 AND removed=1)",
            ).map_err(|e| e.to_string())?;
            for (index, id) in ids.iter().enumerate() {
                if update
                    .execute(params![id, visible - index])
                    .map_err(|e| e.to_string())?
                    != 1
                {
                    return Err("项目列表已变化，请刷新后重新排序".into());
                }
            }
        }
        tx.execute(
            "INSERT INTO settings(key,value) VALUES('sidebar_project_sort',?1)
             ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            [serde_json::to_string(&mode).map_err(|e| e.to_string())?],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::path::Path;

    fn store() -> Store {
        Store::from_connection(Connection::open_in_memory().unwrap()).unwrap()
    }

    #[test]
    fn user_actions_rank_projects_before_agent_startup_and_background_work_does_not() {
        let store = store();
        let a = store.add_project(Path::new("D:/A")).unwrap();
        let b = store.add_project(Path::new("D:/Z")).unwrap();
        let chat = store.create_session(&a.id, None).unwrap();
        let other = store.create_session(&b.id, None).unwrap();
        store.add_project(Path::new(&a.path)).unwrap();
        store.edit_project(&a.id, "改名", &a.path).unwrap();
        let before = store.sidebar().unwrap();
        assert_eq!(before.project_sort, ProjectSort::Recent);
        assert!(before.project_order[&b.id].recent > before.project_order[&a.id].recent);
        store.claim(&chat.id).unwrap();
        let sent = store.sidebar().unwrap();
        let rank = sent.project_order[&a.id].recent;
        assert!(rank > sent.project_order[&b.id].recent);
        assert!(sent.project_order[&a.id].added < sent.project_order[&b.id].added);
        assert!(store.claim(&chat.id).is_err());
        store.claim_chat(&other.id, false).unwrap();
        store
            .save_message(
                "reply",
                &other.id,
                "assistant",
                "完成",
                "agentMessage",
                &json!({}),
            )
            .unwrap();
        store.set_status(&other.id, "idle", None).unwrap();
        store
            .0
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO linkage_workers(worker_id,controller_id) VALUES(?1,?2)",
                params![other.id, chat.id],
            )
            .unwrap();
        store.claim(&other.id).unwrap();
        let after = store.sidebar().unwrap();
        assert_eq!(after.project_order[&a.id].recent, rank);
        assert_eq!(
            after.project_order[&b.id].recent,
            before.project_order[&b.id].recent
        );
    }

    #[test]
    fn manual_mode_survives_reopen_and_restoration_without_overwriting_saved_order() {
        let store = store();
        let a = store.add_project(Path::new("D:/A")).unwrap();
        let b = store.add_project(Path::new("D:/B")).unwrap();
        let manual = ProjectSort::Manual;
        store
            .set_project_sort(manual, Some(vec![a.id.clone(), b.id.clone()]))
            .unwrap();
        store.set_project_sort(ProjectSort::Name, None).unwrap();
        for invalid in [
            vec![b.id.clone()],
            vec![b.id.clone(), b.id.clone()],
            vec![b.id.clone(), "missing".into()],
        ] {
            assert!(store.set_project_sort(manual, Some(invalid)).is_err());
        }
        let store = Store::from_connection(store.0.into_inner().unwrap()).unwrap();
        assert_eq!(store.sidebar().unwrap().project_sort, ProjectSort::Name);
        store.set_project_sort(manual, None).unwrap();
        let c = store.add_project(Path::new("D:/C")).unwrap();
        let ranked = store.sidebar().unwrap();
        assert!(ranked.project_order[&c.id].manual > ranked.project_order[&a.id].manual);
        assert!(ranked.project_order[&a.id].manual > ranked.project_order[&b.id].manual);
        store.project_action(&b.id, "remove").unwrap();
        assert!(!store.sidebar().unwrap().project_order.contains_key(&b.id));
        assert_eq!(store.add_project(Path::new(&b.path)).unwrap().id, b.id);
        let restored = serde_json::to_value(store.sidebar().unwrap()).unwrap();
        assert_eq!(restored["projectSort"], "manual");
        for key in ["added", "recent", "manual"] {
            assert!(
                restored["projectOrder"][&b.id][key].as_i64().unwrap()
                    > restored["projectOrder"][&c.id][key].as_i64().unwrap()
            );
        }
    }

    #[test]
    fn restoring_a_chat_promotes_its_project_only_when_it_was_hidden() {
        let store = store();
        let old = store.add_project(Path::new("D:/A")).unwrap();
        let chat = store.create_session(&old.id, None).unwrap();
        let new = store.add_project(Path::new("D:/B")).unwrap();
        store.project_action(&old.id, "archive").unwrap();
        store.restore_session(&chat.id).unwrap();
        let order = store.sidebar().unwrap().project_order;
        assert!(order[&old.id].added < order[&new.id].added);
        store.project_action(&old.id, "remove").unwrap();
        store.restore_session(&chat.id).unwrap();
        let restored = store.sidebar().unwrap().project_order;
        assert!(restored[&old.id].added > restored[&new.id].added);
    }

    #[test]
    fn legacy_database_ranks_by_user_history_once_and_keeps_original_add_order() {
        let store = store();
        let a = store.add_project(Path::new("D:/A")).unwrap();
        let b = store.add_project(Path::new("D:/Z")).unwrap();
        let chat = store.create_session(&a.id, None).unwrap();
        let other = store.create_session(&b.id, None).unwrap();
        store
            .save_chat_input("first", &other.id, "旧", &json!({}))
            .unwrap();
        store
            .save_chat_input("last", &chat.id, "新", &json!({}))
            .unwrap();
        store
            .save_message(
                "reply",
                &other.id,
                "assistant",
                "完成",
                "agentMessage",
                &json!({}),
            )
            .unwrap();
        let conn = store.0.into_inner().unwrap();
        conn.execute_batch("DROP TABLE sidebar_project_order;")
            .unwrap();
        let store = Store::from_connection(conn).unwrap();
        let order = store.sidebar().unwrap().project_order;
        assert!(order[&a.id].recent > order[&b.id].recent);
        assert!(order[&a.id].added < order[&b.id].added);
        let c = store.add_project(Path::new("D:/C")).unwrap();
        let store = Store::from_connection(store.0.into_inner().unwrap()).unwrap();
        assert!(store.sidebar().unwrap().project_order[&c.id].recent > order[&a.id].recent);
    }
}
