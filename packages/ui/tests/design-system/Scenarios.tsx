import React from 'react';

import { Button } from '@/components/ui/button';
import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { NewWorktreeBranchPicker } from '@/components/session/NewWorktreeBranchPicker';
import { SessionPendingMarks } from '@/components/session/SessionPendingMarks';
import { SessionActivityIndicator } from '@/components/session/SessionActivityIndicator';
import { PromotionFailure } from '@/components/chat/subagents/SubagentPromotionButton';
import { useDeviceInfo } from '@/lib/device';
import { useI18n } from '@/lib/i18n';

const LOCAL_BRANCHES = ['main', 'feature/design-system'];
const REMOTE_BRANCHES = ['origin/main', 'origin/feature/design-system-with-a-very-long-branch-name-for-truncation'];
const DIALOG_PROJECTS = [
  { value: 'alpha', label: 'Alpha' },
  { value: 'beta', label: 'Beta' },
];

const BranchScenario: React.FC = () => {
  const { isMobile } = useDeviceInfo();
  const [branch, setBranch] = React.useState('');

  return (
    <div data-example="branch-picker-group" className="space-y-4">
      <div data-example="branch-picker" className="max-w-sm">
        <NewWorktreeBranchPicker
          value={branch}
          placeholder="Select branch"
          title="Branches"
          localBranches={LOCAL_BRANCHES}
          remoteBranches={REMOTE_BRANCHES}
          isLoading={false}
          isMobile={isMobile}
          onSelect={(picked) => setBranch(picked.value)}
        />
      </div>
      <div data-example="branch-picker-loading" className="max-w-sm">
        <NewWorktreeBranchPicker
          value=""
          placeholder="Select branch"
          title="Branches"
          localBranches={[]}
          remoteBranches={[]}
          isLoading
          isMobile={isMobile}
          onSelect={() => undefined}
        />
      </div>
      <div data-example="branch-picker-empty" className="max-w-sm">
        <NewWorktreeBranchPicker
          value=""
          placeholder="Select branch"
          title="Branches"
          localBranches={[]}
          remoteBranches={[]}
          isLoading={false}
          isMobile={isMobile}
          onSelect={() => undefined}
        />
      </div>
    </div>
  );
};

const DialogScenario: React.FC = () => {
  const { t } = useI18n();
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const [formOpen, setFormOpen] = React.useState(false);
  const [savingOpen, setSavingOpen] = React.useState(false);
  const [status, setStatus] = React.useState('idle');
  const [project, setProject] = React.useState('alpha');
  const [confirmResult, setConfirmResult] = React.useState('none');

  const openForm = () => {
    setStatus('idle');
    setFormOpen(true);
  };

  const askNormal = () => {
    void confirm({
      title: 'Confirm action',
      message: 'Continue with this example?',
      action: 'Continue',
    }).then((accepted) => setConfirmResult(accepted ? 'accepted' : 'declined'));
  };

  const askDanger = () => {
    void confirm({
      title: t('settings.projects.actions.confirmDelete.title', { name: 'Design system' }),
      message: t('settings.projects.actions.confirmDelete.message'),
      action: t('settings.projects.actions.menu.delete'),
      destructive: true,
    }).then((accepted) => setConfirmResult(accepted ? 'accepted' : 'declined'));
  };

  return (
    <div data-example="dialogs" className="flex flex-wrap items-center gap-2">
      <Button id="dialog-open-trigger" size="sm" variant="outline" onClick={openForm}>Open dialog</Button>
      <Button id="dialog-saving-trigger" size="sm" variant="outline" onClick={() => setSavingOpen(true)}>
        Open saving dialog
      </Button>
      <Button id="confirm-normal-trigger" size="sm" variant="outline" onClick={askNormal}>Confirm</Button>
      <Button id="confirm-danger-trigger" size="sm" variant="outline" onClick={askDanger}>Confirm destructive</Button>
      <output data-example-status="confirm-result">{confirmResult}</output>

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Dialog example</DialogTitle>
            <DialogDescription>Change a sample value, then submit.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1">
            <span id="dialog-project-label" className="typography-micro text-muted-foreground">Project</span>
            <Select value={project} onValueChange={setProject}>
              <SelectTrigger id="dialog-project-select" className="w-44" aria-labelledby="dialog-project-label">
                <SelectValue>
                  {(current) => DIALOG_PROJECTS.find((item) => item.value === current)?.label ?? project}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {DIALOG_PROJECTS.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    <span data-option-value={item.value}>{item.label}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {status === 'failed' ? (
            <p role="alert" data-dialog-status="failed" className="typography-meta text-[var(--status-error)]">
              Could not save this example.
            </p>
          ) : null}
          {status === 'done' ? (
            <p role="status" data-dialog-status="done" className="typography-meta text-[var(--status-success)]">
              Saved
            </p>
          ) : null}
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setFormOpen(false)}>Close</Button>
            {status === 'failed' ? (
              <Button id="dialog-retry" size="sm" onClick={() => setStatus('done')}>Retry</Button>
            ) : (
              <Button id="dialog-submit" size="sm" disabled={status === 'done'} onClick={() => setStatus('failed')}>
                {status === 'done' ? 'Saved' : 'Submit'}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={savingOpen} onOpenChange={setSavingOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Saving example</DialogTitle>
            <DialogDescription>A disabled action while a request is in progress.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setSavingOpen(false)}>Close</Button>
            <Button id="dialog-saving-submit" size="sm" disabled aria-busy="true">
              <Spinner aria-hidden />
              Saving
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {confirmDialog}
    </div>
  );
};

const AgentStateScenario: React.FC = () => (
  <div data-example="agent-states" className="space-y-3">
    <div data-agent-row="running" className="flex items-center gap-2">
      <SessionActivityIndicator state="running" />
    </div>
    <div data-agent-row="unread" className="flex items-center gap-2">
      <SessionActivityIndicator state="unread" />
    </div>
    <div data-agent-row="waiting-permission" className="flex items-center gap-2">
      <SessionPendingMarks hasPermission hasForm={false} />
    </div>
    <div data-agent-row="waiting-question" className="flex items-center gap-2">
      <SessionPendingMarks hasPermission={false} hasForm />
    </div>
    <div data-agent-row="failure" className="flex items-center gap-2">
      <span className="typography-meta text-muted-foreground">Subagent conversion:</span>
      <PromotionFailure failure="Could not convert the subagent." />
    </div>
  </div>
);

export const Scenarios: React.FC = () => (
  <section data-example="scenarios" className="space-y-8">
    <h2 className="typography-settings-page-title text-foreground">Scenarios</h2>
    <BranchScenario />
    <DialogScenario />
    <AgentStateScenario />
  </section>
);
