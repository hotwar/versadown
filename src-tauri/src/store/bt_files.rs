use super::*;
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BtFileIntent { Included, Paused, Excluded }

impl BtFileIntent {
    fn as_db(self) -> &'static str {
        match self { Self::Included => "included", Self::Paused => "paused", Self::Excluded => "excluded" }
    }
}

pub(super) fn create_tables(connection: &Connection) -> Result<(), rusqlite::Error> {
    connection.execute_batch("CREATE TABLE IF NOT EXISTS bt_file_intents (
        task_id TEXT NOT NULL, file_index INTEGER NOT NULL,
        intent TEXT NOT NULL CHECK(intent IN ('included','paused','excluded')),
        PRIMARY KEY(task_id,file_index),
        FOREIGN KEY(task_id,file_index) REFERENCES task_files(task_id,file_index) ON DELETE CASCADE
    );")
}

impl TaskStore {
    pub fn bt_file_intents(&self, id: Uuid) -> Result<BTreeMap<u32, BtFileIntent>, StoreError> {
        let connection = self.connection.lock().map_err(|_| StoreError::Poisoned)?;
        let mut query = connection.prepare("SELECT file_index,intent FROM bt_file_intents WHERE task_id=?1")?;
        let rows = query.query_map([id.to_string()], |row| {
            let intent = match row.get::<_, String>(1)?.as_str() {
                "included" => BtFileIntent::Included,
                "paused" => BtFileIntent::Paused,
                "excluded" => BtFileIntent::Excluded,
                _ => return Err(rusqlite::Error::InvalidQuery),
            };
            Ok((row.get(0)?, intent))
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub(crate) fn set_bt_file_intents(&self, id: Uuid, intents: &BTreeMap<u32, BtFileIntent>) -> Result<(), StoreError> {
        let mut connection = self.connection.lock().map_err(|_| StoreError::Poisoned)?;
        let transaction = connection.transaction()?;
        find_with_connection(&transaction, id)?;
        for (index, intent) in intents {
            transaction.execute("INSERT INTO bt_file_intents(task_id,file_index,intent) VALUES (?1,?2,?3)
                ON CONFLICT(task_id,file_index) DO UPDATE SET intent=excluded.intent",
                params![id.to_string(), index, intent.as_db()])?;
        }
        transaction.commit()?;
        Ok(())
    }

    /// Explicit continuation retires engine identities, never payload or file intent.
    pub(crate) fn detach_bt_for_continuation(&self, id: Uuid) -> Result<DownloadTask, StoreError> {
        let mut connection = self.connection.lock().map_err(|_| StoreError::Poisoned)?;
        let transaction = connection.transaction()?;
        let task = find_with_connection(&transaction, id)?;
        remember_deleted_engine_gids(&transaction,
            [task.aria_gid, task.metadata_gid, task.followed_by_gid].into_iter().flatten())?;
        transaction.execute("UPDATE tasks SET status='paused',aria_gid=NULL,metadata_gid=NULL,followed_by_gid=NULL,
            completed_at=NULL,error=NULL,failure_code=NULL,aria_error_code=NULL,p2p_sharing=0,
            download_speed=0,upload_speed=0,connections=0,updated_at=?2 WHERE id=?1",
            params![id.to_string(),current_timestamp()])?;
        transaction.commit()?;
        find_with_connection(&connection,id)
    }

    pub(crate) fn restore_bt_manifest(&self, id: Uuid, files: &[crate::aria2::TransferFile],
        intents: &BTreeMap<u32, BtFileIntent>, context: &TaskPathContext) -> Result<(), StoreError> {
        let mut connection = self.connection.lock().map_err(|_| StoreError::Poisoned)?;
        let transaction = connection.transaction()?;
        let indices = {
            let mut query = transaction.prepare("SELECT file_index FROM task_files WHERE task_id=?1")?;
            let rows = query.query_map([id.to_string()], |row| row.get::<_,u32>(0))?;
            rows.collect::<Result<Vec<_>,_>>()?
        };
        for index in indices.into_iter().filter(|index| !files.iter().any(|file| file.index == *index)) {
            transaction.execute("DELETE FROM task_files WHERE task_id=?1 AND file_index=?2", params![id.to_string(),index])?;
        }
        for file in files {
            transaction.execute("UPDATE task_files SET path=?3,length=?4,completed_length=?5,selected=?6
                WHERE task_id=?1 AND file_index=?2", params![id.to_string(),file.index,file.path,
                sqlite_i64("length",file.length)?,sqlite_i64("completed_length",file.completed_length)?,file.selected])?;
        }
        transaction.execute("DELETE FROM bt_file_intents WHERE task_id=?1",[id.to_string()])?;
        for (index,intent) in intents {
            transaction.execute("INSERT INTO bt_file_intents(task_id,file_index,intent) VALUES (?1,?2,?3)",
                params![id.to_string(),index,intent.as_db()])?;
        }
        transaction.execute("INSERT INTO task_path_context(task_id,output_directory,resource_root) VALUES (?1,?2,?3)
            ON CONFLICT(task_id) DO UPDATE SET output_directory=excluded.output_directory,resource_root=excluded.resource_root",
            params![id.to_string(),context.output_directory,context.resource_root])?;
        transaction.commit()?;
        Ok(())
    }
}
