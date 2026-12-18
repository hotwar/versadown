import { useEffect, useMemo, useRef, useState, type Dispatch, type PointerEvent as ReactPointerEvent, type SetStateAction } from 'react';
import { clearDriveIndex } from '../lib/cloudNameIndex';
import type { CloudHit, SearchDrive } from '../lib/cloudSearch';
import type { CloudAccount, CloudProvider, ProviderDescriptor, XunleiAccountProfile } from '../lib/cloudTypes';
import { accountRecoveryAction, CloudManager, CloudManagerClient, errorMessage } from './CloudManager';
import { useTranslation } from '../i18n';
import { cloudProviderLabel } from '../i18n/cloudProviderLabel';
import { CloudAuthorizationDialog } from './CloudAuthorizationDialog';
import { Dialog, Icon, PageFeedback, useFeedback } from '../ui';

export interface CloudWorkspaceProps {
  client: CloudManagerClient;
  authorizedAccount?: CloudAccount | null;
  visible?: boolean;
  activePage: CloudWorkspacePage;
  onPageChange: Dispatch<SetStateAction<CloudWorkspacePage>>;
  onSearchDrivesChange?(drives: readonly SearchDrive[]): void;
  searchLocation?: CloudHit | null;
  onReturnToSearch?(): void;
  onProvidersChange(providers: readonly ProviderDescriptor[]): void;
  onDownloadTask?(task: unknown): void;
  onOpenNetworkSettings?(): void;
  feedbackHost?: HTMLElement | null;
  privacyDownloadEnabled?: boolean;
}

export type CloudWorkspacePage = 'management' | CloudProvider;

const cloudProviderCardOrderStorageKey = 'versadown.cloud-provider-card-order';
type PendingProviderCardDrag = {
  provider: CloudProvider;
  pointerId: number;
  source: HTMLElement;
  originX: number;
  originY: number;
  offsetX: number;
  offsetY: number;
  order: readonly CloudProvider[];
  previewOrder: readonly CloudProvider[] | null;
  preview: HTMLElement | null;
};

function savedProviderCardOrder(): CloudProvider[] {
  try {
    const saved = JSON.parse(window.localStorage.getItem(cloudProviderCardOrderStorageKey) ?? '[]');
    return Array.isArray(saved) ? saved.filter((provider): provider is CloudProvider => typeof provider === 'string') : [];
  } catch {
    return [];
  }
}

function orderedProviders(catalog: readonly ProviderDescriptor[], preferredOrder: readonly CloudProvider[]): readonly ProviderDescriptor[] {
  const catalogByProvider = new Map(catalog.map((descriptor) => [descriptor.provider, descriptor]));
  const knownOrder = preferredOrder.filter((provider, index) => catalogByProvider.has(provider) && preferredOrder.indexOf(provider) === index);
  return [...knownOrder.map((provider) => catalogByProvider.get(provider)!), ...catalog.filter((descriptor) => !knownOrder.includes(descriptor.provider))];
}

function reorderProviderCards(order: readonly CloudProvider[], provider: CloudProvider, target: CloudProvider, placeAfter: boolean): CloudProvider[] {
  if (provider === target) return [...order];
  const withoutProvider = order.filter((item) => item !== provider);
  const targetIndex = withoutProvider.indexOf(target);
  if (targetIndex < 0) return [...order];
  const insertAt = targetIndex + (placeAfter ? 1 : 0);
  return [...withoutProvider.slice(0, insertAt), provider, ...withoutProvider.slice(insertAt)];
}

function saveProviderCardOrder(order: readonly CloudProvider[]) {
  try {
    window.localStorage.setItem(cloudProviderCardOrderStorageKey, JSON.stringify(order));
  } catch {
    // Sorting is still available when persistent storage is unavailable.
  }
}

type AccountRecoveryError = { action: 'retry' | 'expired' | 'web'; message: string; network: boolean };

export function CloudWorkspace({ authorizedAccount, visible = true, client, activePage, onPageChange, onProvidersChange, onSearchDrivesChange, searchLocation, onReturnToSearch, onDownloadTask, onOpenNetworkSettings, feedbackHost, privacyDownloadEnabled = false }: CloudWorkspaceProps) {
  const { t } = useTranslation();
  const [accounts, setAccounts] = useState<readonly CloudAccount[]>([]);
  const [catalog, setCatalog] = useState<readonly ProviderDescriptor[]>([]);
  const [pendingProviders, setPendingProviders] = useState<readonly CloudProvider[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const recoveringAccounts = loadingCatalog || pendingProviders.length > 0;
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [accountErrors, setAccountErrors] = useState<Partial<Record<CloudProvider, AccountRecoveryError>>>({});
  const [managedProvider, setManagedProvider] = useState<CloudProvider | null>(null);
  useEffect(() => { if (!visible) setManagedProvider(null); }, [visible]);
  const { feedback, publish, clear } = useFeedback();
  const [logoutConfirmProvider, setLogoutConfirmProvider] = useState<CloudProvider | null>(null);
  const [loggingOutProviders, setLoggingOutProviders] = useState<readonly CloudProvider[]>([]);
  useEffect(() => { if (!visible || activePage !== 'management') setLogoutConfirmProvider(null); }, [visible, activePage]);
  const recoveryGeneration = useRef(0);
  const providerRevisions = useRef<Partial<Record<CloudProvider, number>>>({});
  const [visitedAccounts, setVisitedAccounts] = useState<ReadonlySet<string>>(() => new Set());
  const [providerCardOrder, setProviderCardOrder] = useState<readonly CloudProvider[]>(savedProviderCardOrder);
  const [providerCardPreviewOrder, setProviderCardPreviewOrder] = useState<readonly CloudProvider[] | null>(null);
  const [draggingProvider, setDraggingProvider] = useState<CloudProvider | null>(null);
  const [dropTargetProvider, setDropTargetProvider] = useState<CloudProvider | null>(null);
  const pendingProviderCardDrag = useRef<PendingProviderCardDrag | null>(null);
  const activeAccount = activePage === 'management' ? null : accounts.find((account) => account.provider === activePage) ?? null;
  const accountKey = (account: CloudAccount) => `${account.provider}:${account.id}`;
  const activeKey = activeAccount ? accountKey(activeAccount) : null;
  const authorizedProviders = useMemo(() => catalog.filter(descriptor => accounts.some(account => account.provider === descriptor.provider)), [catalog, accounts]);
  const managementCatalog = useMemo(() => orderedProviders(catalog, providerCardPreviewOrder ?? providerCardOrder), [catalog, providerCardOrder, providerCardPreviewOrder]);

  const xunleiAccount = accounts.find(account => account.provider === 'xunlei');
  const [xunleiProfile, setXunleiProfile] = useState<XunleiAccountProfile>();
  useEffect(() => {
    if (!visible || activePage !== 'management' || !xunleiAccount || !client.getXunleiAccountProfile) return;
    let current = true;
    void client.getXunleiAccountProfile().then(profile => {
      if (current && profile.accountId === xunleiAccount.id) setXunleiProfile(profile);
    }).catch(() => { if (current) setXunleiProfile(undefined); });
    return () => { current = false; };
  }, [visible, activePage, xunleiAccount, client]);

  useEffect(() => { onProvidersChange(authorizedProviders); }, [authorizedProviders, onProvidersChange]);

  useEffect(() => {
    onSearchDrivesChange?.(authorizedProviders.filter(d => d.capabilities.list).map(descriptor => ({
      descriptor, accountId: accounts.find(a => a.provider === descriptor.provider)!.id,
    })));
  }, [accounts, authorizedProviders, onSearchDrivesChange]);

  useEffect(() => {
    setVisitedAccounts(current => {
      const next = new Set(accounts.map(accountKey).filter(key => current.has(key) || key === activeKey));
      return next.size === current.size && [...next].every(key => current.has(key)) ? current : next;
    });
  }, [accounts, activeKey]);

  useEffect(() => () => { pendingProviderCardDrag.current?.preview?.remove(); }, []);

  function advanceProviderRevision(provider: CloudProvider) {
    return providerRevisions.current[provider] = (providerRevisions.current[provider] ?? 0) + 1;
  }

  function acceptAccount(account: CloudAccount, source: 'authorization' | 'recovery' = 'authorization') {
    if (source === 'authorization') {
      clearDriveIndex(account.provider);
      // A new session is authoritative even when startup restoration is pending.
      advanceProviderRevision(account.provider);
      setPendingProviders(current => current.filter(provider => provider !== account.provider));
    }
    setAccountErrors(current => {
      const next = { ...current };
      delete next[account.provider];
      return next;
    });
    setAccounts((current) => current.some((item) => item.provider === account.provider)
      ? current.map((item) => item.provider === account.provider ? account : item)
      : [...current, account]);
  }

  useEffect(() => { if (authorizedAccount && catalog.some(item => item.provider === authorizedAccount.provider)) acceptAccount(authorizedAccount); }, [authorizedAccount, catalog]);

  async function logoutFromRetryRow(provider: CloudProvider) {
    const generation = recoveryGeneration.current;
    const revision = advanceProviderRevision(provider);
    const isCurrent = () => generation === recoveryGeneration.current && revision === providerRevisions.current[provider];
    setLogoutConfirmProvider(null);
    setLoggingOutProviders(current => [...current, provider]);
    clear();
    try {
      await client.logoutCloud(provider);
      if (!isCurrent()) return;
      removeAccount(provider);
      setAccountErrors(current => {
        const next = { ...current };
        delete next[provider];
        return next;
      });
      publish(t('ui.cloud.accountRemoved', { name: cloudProviderLabel(provider, t) }), 'success', { replace: true });
    } catch (error) {
      if (!isCurrent()) return;
      const message = errorMessage(error, t('cloud.authorization.restoreSessionFailed'));
      const network = typeof error === 'object' && error !== null && 'code' in error && error.code === 'network_error';
      setAccountErrors(current => ({ ...current, [provider]: { action: 'retry', message, network } }));
      publish(message, 'error', { replace: true });
    } finally {
      if (generation === recoveryGeneration.current) setLoggingOutProviders(current => current.filter(item => item !== provider));
    }
  }

  async function restoreProvider(provider: CloudProvider, generation = recoveryGeneration.current, reportResult = false) {
    const revision = advanceProviderRevision(provider);
    const isCurrent = () => generation === recoveryGeneration.current && revision === providerRevisions.current[provider];
    setPendingProviders(current => [...current, provider]);
    if (reportResult) clear();
    try {
      const account = await client.getCloudAccount(provider);
      if (!isCurrent()) return;
      if (account.provider !== provider) throw new Error(t('cloud.authorization.providerMismatch'));
      acceptAccount(account, 'recovery');
      if (reportResult) publish(t('ui.cloud.accountReady', { name: cloudProviderLabel(provider, t) }), 'success');
    } catch (error) {
      if (!isCurrent()) return;
      const action = accountRecoveryAction(error);
      const network = typeof error === 'object' && error !== null && 'code' in error && error.code === 'network_error';
      const message = errorMessage(error, t('cloud.authorization.restoreSessionFailed'));
      setAccountErrors(current => {
        const next = { ...current };
        if (action === 'authorize') delete next[provider];
        else next[provider] = { action, message, network };
        return next;
      });
      if (action === 'authorize') {
        clearDriveIndex(provider);
        setAccounts(current => current.filter(account => account.provider !== provider));
        onPageChange(current => current === provider ? 'management' : current);
      }
      if (reportResult && action !== 'authorize' && action !== 'retry') publish(message, 'error', { replace: true });
      if (reportResult && action === 'retry') {
        const name = cloudProviderLabel(provider, t);
        publish(t(network ? 'ui.cloud.accountNetworkRetryFailed' : 'ui.cloud.accountRetryFailed', { name }), 'error', {
          details: message,
          action: network && onOpenNetworkSettings ? { label: t('ui.cloud.openNetworkSettings'), onClick: onOpenNetworkSettings } : undefined,
        });
      }
    } finally {
      if (isCurrent()) setPendingProviders(current => current.filter(item => item !== provider));
    }
  }

  async function restoreCatalog(generation: number) {
    setLoadingCatalog(true);
    setRecoveryError(null);
    try {
      const catalogProviders = await client.getCloudProviderCatalog();
      if (generation !== recoveryGeneration.current) return;
      // Account-less providers (public share links only) have no drive to show.
      const descriptors = catalogProviders.filter(descriptor => descriptor.account);
      setCatalog(descriptors);
      for (const { provider } of descriptors) void restoreProvider(provider, generation);
    } catch (error) {
      if (generation === recoveryGeneration.current) {
        setRecoveryError(errorMessage(error, t('cloud.error.readDirectory')));
      }
    } finally {
      if (generation === recoveryGeneration.current) setLoadingCatalog(false);
    }
  }

  const refreshDisabled = recoveringAccounts || loggingOutProviders.length > 0 || (!catalog.length && !recoveryError);

  function refreshAccounts() {
    if (refreshDisabled) return;
    clear();
    const generation = recoveryGeneration.current;
    if (!catalog.length) {
      void restoreCatalog(generation);
      return;
    }
    for (const { provider } of catalog) void restoreProvider(provider, generation);
  }

  useEffect(() => {
    const generation = ++recoveryGeneration.current;
    setAccountErrors({});
    setAccounts([]);
    setCatalog([]);
    setPendingProviders([]);
    setLoggingOutProviders([]);
    setLogoutConfirmProvider(null);
    onPageChange('management');
    void restoreCatalog(generation);
    return () => { recoveryGeneration.current += 1; };
  }, [client, onPageChange]);

  function removeAccount(provider: CloudProvider) {
    clearDriveIndex(provider);
    advanceProviderRevision(provider);
    setPendingProviders(current => current.filter(item => item !== provider));
    setAccounts((current) => current.filter((account) => account.provider !== provider));
    onPageChange(current => current === provider ? 'management' : current);
  }

  function beginProviderCardDrag(provider: CloudProvider, event: ReactPointerEvent<HTMLElement>) {
    if (event.button !== 0 || (event.target as Element).closest('button, input, textarea, select, a')) return;
    const card = event.currentTarget.closest<HTMLElement>('.cloud-manager');
    if (!card) return;
    const bounds = card.getBoundingClientRect();
    pendingProviderCardDrag.current = {
      provider,
      pointerId: event.pointerId,
      source: event.currentTarget,
      originX: event.clientX,
      originY: event.clientY,
      offsetX: event.clientX - bounds.left,
      offsetY: event.clientY - bounds.top,
      order: orderedProviders(catalog, providerCardOrder).map((descriptor) => descriptor.provider),
      previewOrder: null,
      preview: null,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function startProviderCardPreview(pending: PendingProviderCardDrag) {
    if (pending.preview) return;
    const card = pending.source.closest<HTMLElement>('.cloud-manager');
    if (!card) return;
    const bounds = card.getBoundingClientRect();
    const preview = card.cloneNode(true) as HTMLElement;
    preview.classList.add('cloud-provider-drag-preview');
    preview.inert = true;
    preview.style.width = `${bounds.width}px`;
    preview.style.height = `${bounds.height}px`;
    document.body.append(preview);
    pending.preview = preview;
    setDraggingProvider(pending.provider);
  }

  function providerCardAtPointer(event: ReactPointerEvent<HTMLElement>) {
    const directCard = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-cloud-provider]');
    if (directCard?.dataset.cloudProvider) return directCard;
    const grid = event.currentTarget as HTMLElement;
    const bounds = grid.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) return null;
    return [...grid.querySelectorAll<HTMLElement>('[data-cloud-provider]')].sort((left, right) => {
      const leftBounds = left.getBoundingClientRect();
      const rightBounds = right.getBoundingClientRect();
      const leftDistance = Math.hypot(event.clientX - (leftBounds.left + leftBounds.width / 2), event.clientY - (leftBounds.top + leftBounds.height / 2));
      const rightDistance = Math.hypot(event.clientX - (rightBounds.left + rightBounds.width / 2), event.clientY - (rightBounds.top + rightBounds.height / 2));
      return leftDistance - rightDistance;
    })[0] ?? null;
  }

  function updateProviderCardDrag(event: ReactPointerEvent<HTMLElement>) {
    const pending = pendingProviderCardDrag.current;
    if (!pending || pending.pointerId !== event.pointerId) return;
    if (!pending.preview && Math.hypot(event.clientX - pending.originX, event.clientY - pending.originY) < 5) return;
    startProviderCardPreview(pending);
    if (!pending.preview) return;
    event.preventDefault();
    pending.preview.style.left = `${event.clientX - pending.offsetX}px`;
    pending.preview.style.top = `${event.clientY - pending.offsetY}px`;
    const targetCard = providerCardAtPointer(event);
    const target = targetCard?.dataset.cloudProvider as CloudProvider | undefined;
    if (!target || target === pending.provider) return;
    const bounds = targetCard!.getBoundingClientRect();
    const placeAfter = event.clientY > bounds.top + bounds.height / 2
      || (event.clientY >= bounds.top + bounds.height / 4 && event.clientY <= bounds.top + bounds.height * 3 / 4 && event.clientX >= bounds.left + bounds.width / 2);
    const nextOrder = reorderProviderCards(pending.order, pending.provider, target, placeAfter);
    if (nextOrder.every((item, index) => item === pending.previewOrder?.[index])) return;
    pending.previewOrder = nextOrder;
    setProviderCardPreviewOrder(nextOrder);
    setDropTargetProvider(target);
  }

  function clearProviderCardDrag(pending: PendingProviderCardDrag) {
    pending.source.releasePointerCapture?.(pending.pointerId);
    pending.preview?.remove();
    pendingProviderCardDrag.current = null;
    setProviderCardPreviewOrder(null);
    setDraggingProvider(null);
    setDropTargetProvider(null);
  }

  function finishProviderCardDrag(event: ReactPointerEvent<HTMLElement>) {
    const pending = pendingProviderCardDrag.current;
    if (!pending || pending.pointerId !== event.pointerId) return;
    updateProviderCardDrag(event);
    const nextOrder = pending.previewOrder;
    clearProviderCardDrag(pending);
    if (!nextOrder) return;
    setProviderCardOrder(nextOrder);
    saveProviderCardOrder(nextOrder);
  }

  function cancelProviderCardDrag(event: ReactPointerEvent<HTMLElement>) {
    const pending = pendingProviderCardDrag.current;
    if (pending && pending.pointerId === event.pointerId) clearProviderCardDrag(pending);
  }

  function reorderByKeyboard(provider: CloudProvider, direction: -1 | 1) {
    const order = managementCatalog.map(item => item.provider), index = order.indexOf(provider), target = order[index + direction];
    if (!target) return;
    const next = reorderProviderCards(order, provider, target, direction > 0);
    setProviderCardOrder(next);
    saveProviderCardOrder(next);
  }

  const managedDescriptor = catalog.find(item => item.provider === managedProvider);
  const statusMessage = recoveryError ? t('cloud.recoveryFailed', { detail: recoveryError }) : feedback?.message ?? (recoveringAccounts ? t('cloud.readingAccountStatus') : undefined);
  const statusKind = recoveryError ? 'error' : feedback?.kind ?? 'working';

  return <section className={`cloud-workspace${activePage === 'management' ? '' : ' cloud-workspace--files'}`} aria-label={t('cloud.workspace')}>
    {activePage === 'management' && <section className="cloud-management-panel" aria-label={t('cloud.management')}>
      <PageFeedback host={visible ? feedbackHost : null} message={statusMessage} kind={statusKind} details={feedback?.details} action={recoveryError ? undefined : feedback?.action} onDismiss={feedback ? () => clear() : undefined}/>
      <div className="vd-cloud-account-title"><h2>{t('ui.cloud.accounts')}</h2></div>
      <div className="vd-cloud-account-toolbar">
        <button type="button" className="vd-icon-button cloud-refresh-button" disabled={refreshDisabled}
          aria-label={t('ui.cloud.refreshAccounts')} data-tooltip={t('ui.cloud.refreshAccounts')} onClick={refreshAccounts}>
          <Icon name="refresh" size={16} />
        </button>
      </div>
      <div className="vd-cloud-account-table" role="table" aria-label={t('ui.cloud.accountTable')}>
      <div className="vd-cloud-account-columns vd-workspace-table-header" role="row"><span role="columnheader">{t('ui.cloud.provider')}</span><span role="columnheader">{t('download.sort.size')}</span><span role="columnheader">{t('ui.cloud.accountInfo')}</span></div>
      <div className="cloud-provider-auths" role="rowgroup" onPointerMove={updateProviderCardDrag} onPointerUp={finishProviderCardDrag} onPointerCancel={cancelProviderCardDrag}>{managementCatalog.map((descriptor) => {
        const { provider } = descriptor;
        const providerName = cloudProviderLabel(provider, t);
        const failure = accountErrors[provider];
        const pending = pendingProviders.includes(provider);
        const loggingOut = loggingOutProviders.includes(provider);
        const account = accounts.find((item) => item.provider === provider);
        const state = pending ? 'working' : failure ? 'warning' : account ? 'success' : 'idle';
        const stateLabel = pending ? t('ui.cloud.checking')
          : failure?.action === 'expired' ? t('ui.cloud.authorizationExpired')
          : failure?.action === 'web' ? t('ui.cloud.webVerificationRequired')
          : failure ? t(failure.network ? 'ui.cloud.accountNetworkFailed' : 'ui.cloud.accountCheckFailed')
          : account ? t('ui.cloud.authorized') : t('ui.cloud.notAuthorized');
        const stateHint = pending ? t('cloud.readingAccountStatus')
          : failure?.network ? t('ui.cloud.accountNetworkHint', { detail: failure.message })
          : failure?.message ?? (!account ? t('cloud.authorization.notAuthorized') : undefined);
        const needsAuthorization = failure?.action === 'expired' || failure?.action === 'web';
        const busy = pending || loggingOut;
        const profile = provider === 'xunlei' && xunleiProfile?.accountId === account?.id ? xunleiProfile : undefined;
        const member = profile?.membership;
        const name = profile?.nickname || account?.displayName;
        return <div key={provider} role="row" tabIndex={0} data-cloud-provider={provider} className={`cloud-manager vd-cloud-account-row${draggingProvider === provider ? ' cloud-provider-dragging' : ''}${dropTargetProvider === provider ? ' cloud-provider-drop-target' : ''}`}>
          <div role="cell" className="vd-cloud-provider-name">
            <span className="vd-cloud-reorder" role="button" tabIndex={0} aria-label={t('ui.cloud.reorderProvider', { name: providerName })} data-tooltip={t('ui.cloud.reorderHint')}
              onPointerDown={event => beginProviderCardDrag(provider, event)} onKeyDown={event => { if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); reorderByKeyboard(provider, event.key === 'ArrowUp' ? -1 : 1); } }}><Icon name="grip" size={14} /></span>
            <Icon name="cloud" size={15} />
            {account && !needsAuthorization ? <button type="button" className="cloud-account-provider-link" aria-label={t('ui.cloud.openDrive', { name: providerName })}
              title={providerName} onClick={() => onPageChange(provider)}>{providerName}</button> : <span title={providerName}>{providerName}</span>}
          </div>
          <div role="cell" className="vd-cloud-account-size">
            <span className="vd-cloud-size-placeholder">–</span>
            <div className="vd-cloud-account-actions" role="group" aria-label={t('ui.cloud.actions')}>
              <button type="button" className="vd-icon-button" disabled={busy || needsAuthorization || (!account && failure?.action !== 'retry')}
                aria-label={t('cloud.action.refresh')} data-tooltip={t('cloud.action.refresh')}
                onClick={() => void restoreProvider(provider, recoveryGeneration.current, true)}><Icon name="refresh" size={16} /></button>
              <button type="button" className="vd-icon-button" disabled={busy || Boolean(account && !needsAuthorization)}
                data-guide-anchor="authorize" aria-label={t(needsAuthorization ? 'ui.cloud.reauthorize' : 'ui.cloud.authorize')} data-tooltip={t(needsAuthorization ? 'ui.cloud.reauthorize' : 'ui.cloud.authorize')}
                onClick={() => setManagedProvider(provider)}><Icon name="key" size={16} /></button>
              <button type="button" className="vd-icon-button" disabled={busy || (!account && !failure)}
                aria-label={t('ui.cloud.signOut')} data-tooltip={t('ui.cloud.signOut')}
                onClick={() => setLogoutConfirmProvider(provider)}><Icon name="logout" size={16} /></button>
            </div>
          </div>
          <div role="cell" className="vd-cloud-account-info">
            {name && <span className="vd-cloud-account-name" title={name}>{name}</span>}
            <div className="vd-cloud-account-meta">
              {!needsAuthorization && member && member.kind !== 'none' && <span>{t(`cloud.xunlei.membership.${member.kind}`, { level: member.level ?? '' })}</span>}
              <span className="vd-cloud-account-state" data-state={state} data-tooltip={stateHint}>{stateLabel}</span>
            </div>
          </div>
        </div>;
      })}</div></div>
    </section>}
    <Dialog open={visible && activePage === 'management' && logoutConfirmProvider !== null} role="alertdialog" className="vd-cloud-confirm" title={t('cloud.confirmAction', { action: t('ui.cloud.signOut') })} onClose={() => setLogoutConfirmProvider(null)}
      footer={<><button type="button" className="secondary" onClick={() => setLogoutConfirmProvider(null)}>{t('dialog.cancel')}</button><button type="button" className="danger-button" onClick={() => { if (logoutConfirmProvider) void logoutFromRetryRow(logoutConfirmProvider); }}>{t('cloud.confirmAction', { action: t('ui.cloud.signOut') })}</button></>}>
      <p>{t('cloud.logoutWarning')}</p>
    </Dialog>
    {managedDescriptor && <CloudAuthorizationDialog descriptor={managedDescriptor} client={client} initialAccount={accountErrors[managedDescriptor.provider]?.action === 'expired' || accountErrors[managedDescriptor.provider]?.action === 'web' ? undefined : accounts.find(account => account.provider === managedProvider)}
      recoveryAuthorization={accountErrors[managedDescriptor.provider]?.action === 'expired' ? 'expired' : accountErrors[managedDescriptor.provider]?.action === 'web' ? 'web' : undefined}
      onClose={() => setManagedProvider(null)} onAuthorized={account => { acceptAccount(account); setManagedProvider(null); publish(t('ui.cloud.accountReady', { name: cloudProviderLabel(account.provider, t) }), 'success', { replace: true }); }}
      onLoggedOut={provider => { removeAccount(provider); setManagedProvider(null); publish(t('ui.cloud.accountRemoved', { name: cloudProviderLabel(provider, t) }), 'success', { replace: true }); }}/>}

    {/* Keep visited account workspaces alive during navigation, including their
        in-flight upload callbacks and results. Removing/replacing an account
        unmounts its workspace, so state never leaks into another login. */}
    {accounts.filter(account => visitedAccounts.has(accountKey(account)) || accountKey(account) === activeKey).map(account => <div className="cloud-file-workspace" key={`files:${accountKey(account)}`} hidden={accountKey(account) !== activeKey}>
      <CloudManager
      descriptor={catalog.find(d => d.provider === account.provider)!}
      provider={account.provider}
      client={client}
      initialAccount={account}
      searchLocation={searchLocation?.drive.descriptor.provider === account.provider &&
        searchLocation.drive.accountId === account.id ? searchLocation : null}
      onReturnToSearch={onReturnToSearch}
      workspaceVisible={visible && accountKey(account) === activeKey}
      feedbackHost={feedbackHost}
      privacyDownloadEnabled={privacyDownloadEnabled}
      restoreOnMount={false}
      showSessionActions={false}
      onDownloadTask={onDownloadTask}
      onAccountAuthorized={acceptAccount}
      onAccountLoggedOut={removeAccount}
    /></div>)}
  </section>;
}
