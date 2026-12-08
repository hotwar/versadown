use super::*;

/// The engine's destination and the torrent's metadata root are independent of
/// the task's editable/display name. Neither value comes from global settings.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct TaskPathContext {
    pub output_directory: Option<String>,
    pub resource_root: Option<String>,
}

pub(super) fn create_tables(connection: &Connection) -> Result<(), rusqlite::Error> {
    connection.execute_batch("CREATE TABLE IF NOT EXISTS task_path_context (
        task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
        output_directory TEXT,
        resource_root TEXT
    );")
}

impl TaskStore {
    pub(crate) fn task_path_context(&self, task_id: Uuid) -> Result<TaskPathContext, StoreError> {
        let connection = self.connection.lock().map_err(|_| StoreError::Poisoned)?;
        Ok(connection.query_row(
            "SELECT output_directory, resource_root FROM task_path_context WHERE task_id=?1",
            [task_id.to_string()],
            |row| Ok(TaskPathContext { output_directory: row.get(0)?, resource_root: row.get(1)? }),
        ).optional()?.unwrap_or_default())
    }

    pub(crate) fn record_task_path_context(
        &self, task_id: Uuid, output_directory: Option<&str>, resource_root: Option<&str>,
    ) -> Result<(), StoreError> {
        if output_directory.is_none() && resource_root.is_none() { return Ok(()); }
        let connection = self.connection.lock().map_err(|_| StoreError::Poisoned)?;
        connection.execute(
            "INSERT INTO task_path_context(task_id,output_directory,resource_root) VALUES (?1,?2,?3)
             ON CONFLICT(task_id) DO UPDATE SET
             output_directory=COALESCE(excluded.output_directory,task_path_context.output_directory),
             resource_root=COALESCE(excluded.resource_root,task_path_context.resource_root)",
            params![task_id.to_string(), output_directory, resource_root],
        )?;
        Ok(())
    }
}
