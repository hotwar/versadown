import { QueueTask } from '../lib/types';
import { TaskDetails } from './TaskDetails';
import { useTranslation } from '../i18n';
import { Dialog } from '../ui';

interface TaskDetailsDialogProps {
  task: QueueTask;
  onClose(): void;
}

export function TaskDetailsDialog({ task, onClose }: TaskDetailsDialogProps) {
  const { t } = useTranslation();
  return <Dialog open title={t('details.title')} closeLabel={t('details.close')} onClose={onClose} className="task-details-dialog">
    <div className="task-details-dialog-content"><TaskDetails task={task}/></div>
  </Dialog>;
}
