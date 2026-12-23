(() => {
  const api = window.budgetSupabase;
  const app = window.budgetApp;
  if (!api || !app) return;

  const syncStatus = document.querySelector("#sync-status");
  const retryButton = document.querySelector("#sync-retry");
  const firstTransferPanel = document.querySelector("#first-transfer-panel");
  const firstTransferMessage = document.querySelector("#first-transfer-message");
  const transferSummary = document.querySelector("#transfer-summary");
  const firstTransferError = document.querySelector("#first-transfer-error");
  const transferButton = document.querySelector("#transfer-budget");
  const conflictPanel = document.querySelector("#conflict-panel");
  const localConflictSummary = document.querySelector("#local-conflict-summary");
  const cloudConflictSummary = document.querySelector("#cloud-conflict-summary");
  const keepLocalButton = document.querySelector("#keep-local-version");
  const useCloudButton = document.querySelector("#use-cloud-version");
  const conflictError = document.querySelector("#conflict-error");
const initialMismatchPanel = document.querySelector("#initial-mismatch-panel");
const initialMismatchMessage = document.querySelector("#initial-mismatch-message");
const useExcelButton = document.querySelector("#use-excel-version");
const useSupabaseButton = document.querySelector("#use-supabase-version");
const initialMismatchError = document.querySelector("#initial-mismatch-error");
  const storageKeyPrefix = "budget-sync-v1:";

  const currencyFormatter = new Intl.NumberFormat("sv-SE", {
    style: "currency",
    currency: "SEK",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });

  let user = null;
  let generation = 0;
  let initialization = null;
  let ready = false;
  let baseline = null;
  let realtimeChannel = null;
  let pendingRealtimeRefresh = false;
  let realtimeRevision = 0;
let conflict = null;
let firstTransferPending = false;
let syncTimer = null;
let operationInProgress = false;
let excelSyncInProgress = false;

  function setStatus(message, state = "") {
    syncStatus.textContent = message;
    syncStatus.className = `sync-status${state ? ` ${state}` : ""}`;
    retryButton.hidden = state !== "error" && state !== "pending";
  }

  function setPanelError(element, message) {
    element.textContent = message;
    element.hidden = message.length === 0;
  }

  function normalizeSnapshot(value) {
    if (value === null || typeof value !== "object") return null;
    const accountBalance = Number(value.accountBalance);
    if (!Number.isFinite(accountBalance) || accountBalance < 0 || !Array.isArray(value.categories)) return null;

    const categories = [];
    let accountExpression = null;
    let hasMetadata = false;
    for (const category of value.categories) {
      if (category === null || typeof category !== "object") return null;
      if (category._budgetMetadata === true) {
        if (hasMetadata || typeof category.accountExpression !== "string" || category.accountExpression.trim().length === 0) return null;
        hasMetadata = true;
        accountExpression = category.accountExpression.trim();
        continue;
      }
      if (typeof category.name !== "string") return null;
      const amount = Number(category.amount);
      if (!Number.isFinite(amount) || amount < 0 || category.name.trim().length === 0) return null;
      categories.push({
        name: category.name.trim(),
        amount,
        icon: typeof category.icon === "string" ? category.icon : "•",
        ...(typeof category.expression === "string" && category.expression.length > 0
          ? { expression: category.expression }
          : {}),
      });
    }

    return { accountBalance, accountExpression, categories };
  }

  function snapshotFromRow(row) {
    if (!row || row.account_balance === null || row.account_balance === undefined) return null;
    return normalizeSnapshot({
      accountBalance: Number(row.account_balance),
      categories: row.categories,
    });
  }

  function sameSnapshot(left, right) {
    const a = normalizeSnapshot(left);
    const b = normalizeSnapshot(right);
    if (!a || !b) return false;
    if (Math.round(a.accountBalance * 100) !== Math.round(b.accountBalance * 100)
      || a.accountExpression !== b.accountExpression
      || a.categories.length !== b.categories.length) {
      return false;
    }

    return a.categories.every((category, index) => {
      const other = b.categories[index];
      return category.name === other.name
        && Math.round(category.amount * 100) === Math.round(other.amount * 100)
        && category.icon === other.icon
        && (category.expression ?? null) === (other.expression ?? null);
    });
  }

  function localSnapshot() {
    return normalizeSnapshot(app.getSnapshot());
  }

  function metadataKey(userId) {
    return `${storageKeyPrefix}${userId}`;
  }

  function readMetadata(userId) {
    try {
      const raw = localStorage.getItem(metadataKey(userId));
      if (!raw) return null;
      const metadata = JSON.parse(raw);
      const savedBaseline = normalizeSnapshot(metadata?.baseline);
      return savedBaseline ? { baseline: savedBaseline } : null;
    } catch {
      setStatus("Synkhistoriken kunde inte läsas. Lokala ändringar bevaras.", "error");
      return null;
    }
  }

  function saveMetadata(userId, snapshot) {
    baseline = snapshot;
    try {
      localStorage.setItem(metadataKey(userId), JSON.stringify({ baseline: snapshot }));
      return true;
    } catch (error) {
      setStatus(`Budgeten synkroniserades, men synkhistoriken kunde inte sparas: ${error.message}`, "error");
      return false;
    }
  }

  function appendSummary(container, snapshot, compact = false) {
    container.replaceChildren();
    const total = snapshot.categories.reduce((sum, category) => sum + category.amount, 0);
    const topLine = document.createElement("p");
    topLine.className = "sync-summary-total";
    topLine.textContent = `På kontot ${currencyFormatter.format(snapshot.accountBalance)} · Fördelat ${currencyFormatter.format(total)}`;
    container.append(topLine);

    const count = document.createElement("p");
    count.className = "sync-summary-count";
    count.textContent = `${snapshot.categories.length} ${snapshot.categories.length === 1 ? "kategori" : "kategorier"}`;
    container.append(count);

    if (!compact) {
      const list = document.createElement("ul");
      list.className = "sync-category-list";
      snapshot.categories.forEach((category) => {
        const item = document.createElement("li");
        item.textContent = `${category.name}: ${currencyFormatter.format(category.amount)}`;
        list.append(item);
      });
      container.append(list);
    }
  }

  function showFirstTransfer(message) {
    conflict = null;
    conflictPanel.hidden = true;
    firstTransferPending = true;
    firstTransferPanel.hidden = false;
    firstTransferMessage.textContent = message;
    const snapshot = localSnapshot();
    if (snapshot) appendSummary(transferSummary, snapshot);
    setPanelError(firstTransferError, "");
  }

  function hideFirstTransfer() {
    firstTransferPending = false;
    firstTransferPanel.hidden = true;
  }

  function showConflict(local, remoteRow) {
    const remote = snapshotFromRow(remoteRow);
    if (!remote) {
      setStatus("Molnbudgeten har ett ogiltigt format. Lokala uppgifter är bevarade.", "error");
      return;
    }

    hideFirstTransfer();
    conflict = { localSnapshot: local, remoteSnapshot: remote, remoteRow };
    appendSummary(localConflictSummary, local);
    appendSummary(cloudConflictSummary, remote);
    setPanelError(conflictError, "");
    conflictPanel.hidden = false;
    setStatus("Konflikt: välj vilken budgetversion som ska behållas.", "conflict");
  }

  function markSynchronized(snapshot, row, userId) {
    conflict = null;
    conflictPanel.hidden = true;
    hideFirstTransfer();
    if (saveMetadata(userId, snapshot)) {
      setStatus("Synkroniserad", "success");
    }
  }

  function markPersistedRow(row, userId) {
    const snapshot = snapshotFromRow(row);
    if (!snapshot) throw new Error("Supabase returnerade en ogiltig budget efter sparning.");
    markSynchronized(snapshot, row, userId);
    return snapshot;
  }

  function applyCloudVersion(snapshot, row, userId) {
    app.applySnapshot(snapshot);
    markSynchronized(snapshot, row, userId);
  }

  async function handleRealtimeRow(row, userId, expectedGeneration) {
    if (!isCurrent(userId, expectedGeneration)) return;
    if (!row) {
      await reconcileRow(null, userId, expectedGeneration, false);
      return;
    }

    const remote = snapshotFromRow(row);
    const local = localSnapshot();
    if (!remote || !local) {
      await reconcileRow(row, userId, expectedGeneration, false);
      return;
    }

    if (baseline && sameSnapshot(remote, baseline)) {
      if (sameSnapshot(local, baseline)) setStatus("Synkroniserad", "success");
      return;
    }

    if (sameSnapshot(local, remote)) {
      markSynchronized(local, row, userId);
      ready = true;
      return;
    }

    await reconcileRow(row, userId, expectedGeneration, false);
  }

  function isCurrent(userId, expectedGeneration) {
    return user?.id === userId && generation === expectedGeneration;
  }

  function scheduleSync() {
    if (!user || !ready || conflict || firstTransferPending) return;
    window.clearTimeout(syncTimer);
    syncTimer = window.setTimeout(syncLocalChanges, 500);
  }

async function runExcelSync(initialSource) {
  const userId = user?.id;
  const expectedGeneration = generation;

  if (!user || !ready || excelSyncInProgress || conflict || firstTransferPending) return;
    if (!navigator.onLine) return;

    excelSyncInProgress = true;
    try {
      hideInitialMismatch();
      setStatus("Synkroniserar med Excel…", "pending");

      const body = initialSource ? { initialSource } : {};
      const { data, error } = await api.client.functions.invoke("excel-sync", { body });
      if (!isCurrent(userId, expectedGeneration)) return;
      let result;
      if (error) {
        result = error.data ?? { status: "error", message: error.message || "Fel vid Excel-synkronisering" };
      } else {
        result = data ?? { status: "error", message: "Tomt svar från Excel-synkronisering." };
      }

      switch (result.status) {
        case "no-op":
          setStatus("Synkroniserad", "success");
          break;
case "excel-to-supabase": {
  const userId = user.id;
  const expectedGeneration = generation;
  const row = await api.loadBudget();

  if (!isCurrent(userId, expectedGeneration)) break;

  await reconcileRow(row, userId, expectedGeneration, false);

  if (!conflict && ready) {
    setStatus("Excel → Supabase synkroniserad", "success");
  }
  break;
}
        case "supabase-to-excel":
          setStatus("Supabase → Excel synkroniserad", "success");
          break;
        case "conflict":
          setStatus("Konflikt: Excel och Supabase har ändrats. Granska och hantera.", "conflict");
          break;
        case "initial-mismatch":
          if (initialMismatchPanel) initialMismatchPanel.hidden = false;
          if (initialMismatchMessage) initialMismatchMessage.textContent = "Värdena skiljer sig. Välj om Excel eller Supabase ska användas som källa.";
          setStatus("Första synkronisering: välj källa.", "pending");
          break;
        default:
          setStatus(`Excel-synkronisering: ${result.message ?? "Okänt resultat"}.`, "error");
      }
    } catch (error) {
      setStatus(`Excel-synkronisering misslyckades: ${error.message}. Lokala ändringar är bevarade.`, "error");
    } finally {
      excelSyncInProgress = false;
    }
  }

  api.runExcelSync = runExcelSync;

  async function reconcileRow(row, userId, expectedGeneration, allowAutosync = true) {
    if (!isCurrent(userId, expectedGeneration)) return;
    if (!row) {
      ready = false;
      const savedMetadata = readMetadata(userId);
      baseline = savedMetadata?.baseline ?? null;
      showFirstTransfer(savedMetadata
        ? "Molnbudgeten saknas, men dina lokala uppgifter finns kvar. Granska dem innan du överför igen."
        : "Granska de här lokala uppgifterna. De förs inte över förrän du godkänner.");
      setStatus("Ingen molnbudget hittades.", "pending");
      return;
    }

    const remote = snapshotFromRow(row);
    if (!remote) {
      ready = false;
      setStatus("Molnbudgeten har ett ogiltigt format. Lokala uppgifter är bevarade.", "error");
      return;
    }

    const local = localSnapshot();
    const hasLocalData = app.hasSavedLocalBudget();
    const savedMetadata = readMetadata(userId);
    const savedBaseline = savedMetadata?.baseline ?? null;

    if (!savedBaseline) {
      if (!hasLocalData || sameSnapshot(local, remote)) {
        applyCloudVersion(remote, row, userId);
        ready = true;
        return;
      }

      ready = true;
      showConflict(local, row);
      return;
    }

    if (!hasLocalData) {
      applyCloudVersion(remote, row, userId);
      ready = true;
      return;
    }

    const localChanged = !sameSnapshot(local, savedBaseline);
    const remoteChanged = !sameSnapshot(remote, savedBaseline);
    if (sameSnapshot(local, remote)) {
      markSynchronized(local, row, userId);
      ready = true;
    } else if (localChanged && remoteChanged) {
      ready = true;
      showConflict(local, row);
    } else if (remoteChanged) {
      applyCloudVersion(remote, row, userId);
      ready = true;
    } else if (localChanged) {
      baseline = savedBaseline;
      ready = true;
      setStatus("Lokala ändringar väntar på synkronisering.", "pending");
      if (allowAutosync) {
        scheduleSync();
      }
    } else {
      markSynchronized(remote, row, userId);
      ready = true;
    }
  }

  async function refreshFromRealtime(userId, expectedGeneration, revision) {
    try {
      const row = await api.loadBudget();
      if (!isCurrent(userId, expectedGeneration) || revision !== realtimeRevision) return;
      await handleRealtimeRow(row, userId, expectedGeneration);
    } catch (error) {
      if (isCurrent(userId, expectedGeneration) && revision === realtimeRevision) {
        setStatus(`Realtime-uppdateringen misslyckades: ${error.message}`, "error");
      }
    }
  }

  function attachRealtime(userId, expectedGeneration) {
    if (realtimeChannel) {
      api.client.removeChannel(realtimeChannel);
      realtimeChannel = null;
    }

    realtimeChannel = api.client
      .channel(`budget-sync-${userId}`)
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "budgets",
        filter: `user_id=eq.${userId}`,
      }, () => {
        if (!isCurrent(userId, expectedGeneration)) return;
        const revision = ++realtimeRevision;
        if (!ready) {
          pendingRealtimeRefresh = true;
          return;
        }
        window.setTimeout(() => {
          if (isCurrent(userId, expectedGeneration) && revision === realtimeRevision) {
            refreshFromRealtime(userId, expectedGeneration, revision);
          }
        }, 0);
      })
      .subscribe((status) => {
        if (!isCurrent(userId, expectedGeneration)) return;
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setStatus("Realtime kunde inte ansluta. Automatisk kontroll försöker igen när nätverket är tillgängligt.", "error");
        }
      });
  }

  async function initializeForUser(nextUser, force = false) {
    if (!nextUser) return;
    if (user?.id === nextUser.id && initialization) return initialization;
    if (user?.id === nextUser.id && ready && !force) return;

    if (user?.id !== nextUser.id) {
      generation += 1;
      pendingRealtimeRefresh = false;
      realtimeRevision += 1;
      if (syncTimer) window.clearTimeout(syncTimer);
    }
    user = nextUser;
    const userId = nextUser.id;
    const expectedGeneration = generation;
    baseline = readMetadata(userId)?.baseline ?? null;
    ready = false;
    setStatus("Kontrollerar synkronisering…");
    attachRealtime(userId, expectedGeneration);

    initialization = (async () => {
      try {
        const row = await api.loadBudget();
        if (!isCurrent(userId, expectedGeneration)) return;
        await reconcileRow(row, userId, expectedGeneration);

        if (pendingRealtimeRefresh && isCurrent(userId, expectedGeneration)) {
          pendingRealtimeRefresh = false;
          await refreshFromRealtime(userId, expectedGeneration, realtimeRevision);
        }

        await runExcelSync();
      } catch (error) {
        if (!isCurrent(userId, expectedGeneration)) return;
        ready = false;
        setStatus(`Molnbudgeten kunde inte läsas: ${error.message}. Lokala ändringar är bevarade.`, "error");
      }
    })().finally(() => {
      if (isCurrent(userId, expectedGeneration)) initialization = null;
    });
    return initialization;
  }

  async function syncLocalChanges() {
    if (!user || !ready || operationInProgress || conflict || firstTransferPending) return;
    const beforeSync = localSnapshot();
    if (baseline && sameSnapshot(beforeSync, baseline)) {
      setStatus("Synkroniserad", "success");
      return;
    }
    if (!navigator.onLine) {
      setStatus("Offline: lokala ändringar väntar på synkronisering.", "pending");
      return;
    }

    const userId = user.id;
    const expectedGeneration = generation;
    if (!baseline) return;

    operationInProgress = true;
    try {
      const row = await api.loadBudget();
      if (!isCurrent(userId, expectedGeneration)) return;
      if (!row) {
        ready = false;
        showFirstTransfer("Molnbudgeten saknas. Dina lokala ändringar finns kvar och behöver godkännas innan en ny överföring.");
        setStatus("Molnbudgeten saknas.", "error");
        return;
      }

      const remote = snapshotFromRow(row);
      if (!remote) throw new Error("Molnbudgeten har ett ogiltigt format.");
      const local = localSnapshot();
      if (!local) throw new Error("Den lokala budgeten har ett ogiltigt format.");
      const localChanged = !sameSnapshot(local, baseline);
      const remoteChanged = !sameSnapshot(remote, baseline);

      if (sameSnapshot(local, remote)) {
        markSynchronized(local, row, userId);
      } else if (localChanged && remoteChanged) {
        showConflict(local, row);
      } else if (remoteChanged) {
        applyCloudVersion(remote, row, userId);
      } else if (localChanged) {
        const savedRow = await api.saveBudget(local.accountBalance, local.categories, row, local.accountExpression);
        if (!isCurrent(userId, expectedGeneration)) return;
        const savedSnapshot = markPersistedRow(savedRow, userId);
        if (!sameSnapshot(app.getSnapshot(), savedSnapshot)) scheduleSync();
        await runExcelSync();
      } else {
        markSynchronized(remote, row, userId);
      }
    } catch (error) {
      if (!isCurrent(userId, expectedGeneration)) return;
      if (error.code === "BUDGET_CONFLICT") {
        try {
          const latestRow = await api.loadBudget();
          if (latestRow) await reconcileRow(latestRow, userId, expectedGeneration);
          else showFirstTransfer("Molnbudgeten saknas. Dina lokala uppgifter är bevarade.");
        } catch (readError) {
          setStatus(`Konflikten kunde inte kontrolleras: ${readError.message}. Lokala ändringar är bevarade.`, "error");
        }
      } else {
        setStatus(`Synkroniseringen misslyckades: ${error.message}. Ändringar väntar lokalt.`, "error");
      }
    } finally {
      operationInProgress = false;
    }
  }

  async function transferLocalBudget() {
    if (!user || !firstTransferPending || operationInProgress) return;
    if (!window.confirm("Överföra den visade lokala budgeten till Supabase?")) return;

    operationInProgress = true;
    transferButton.disabled = true;
    setPanelError(firstTransferError, "");
    setStatus("Överför budgeten…");
    const userId = user.id;
    const expectedGeneration = generation;
    try {
      const row = await api.loadBudget();
      if (!isCurrent(userId, expectedGeneration)) return;
      if (row) {
        await reconcileRow(row, userId, expectedGeneration);
        return;
      }

      const snapshot = localSnapshot();
      const savedRow = await api.saveBudget(snapshot.accountBalance, snapshot.categories, null, snapshot.accountExpression);
      if (!isCurrent(userId, expectedGeneration)) return;
      const savedSnapshot = markPersistedRow(savedRow, userId);
      ready = true;
      attachRealtime(userId, expectedGeneration);
      if (!sameSnapshot(app.getSnapshot(), savedSnapshot)) scheduleSync();
      await runExcelSync();
    } catch (error) {
      if (!isCurrent(userId, expectedGeneration)) return;
      if (error.code === "BUDGET_CONFLICT") {
        try {
          const latestRow = await api.loadBudget();
          if (latestRow) await reconcileRow(latestRow, userId, expectedGeneration);
          else showFirstTransfer("Överföringen kunde inte slutföras. Dina lokala uppgifter är bevarade.");
        } catch (readError) {
          setPanelError(firstTransferError, readError.message);
        }
      } else {
        setPanelError(firstTransferError, `Överföringen misslyckades: ${error.message}. Dina lokala uppgifter är bevarade.`);
        setStatus("Överföringen misslyckades.", "error");
      }
    } finally {
      operationInProgress = false;
      transferButton.disabled = false;
    }
  }

  async function keepLocalVersion() {
    if (!conflict || !user || operationInProgress) return;
    const userId = user.id;
    const expectedGeneration = generation;
    const local = localSnapshot();
    const expectedRow = conflict.remoteRow;
    operationInProgress = true;
    keepLocalButton.disabled = true;
    useCloudButton.disabled = true;
    setPanelError(conflictError, "");
    setStatus("Sparar vald lokal version…");

    try {
      const row = await api.saveBudget(local.accountBalance, local.categories, expectedRow, local.accountExpression);
      if (!isCurrent(userId, expectedGeneration)) return;
      const savedSnapshot = markPersistedRow(row, userId);
      ready = true;
      if (!sameSnapshot(app.getSnapshot(), savedSnapshot)) scheduleSync();
      await runExcelSync();
    } catch (error) {
      if (!isCurrent(userId, expectedGeneration)) return;
      if (error.code === "BUDGET_CONFLICT") {
        try {
          const latestRow = await api.loadBudget();
          if (latestRow) await reconcileRow(latestRow, userId, expectedGeneration);
          else showFirstTransfer("Molnbudgeten saknas. Dina lokala uppgifter är bevarade.");
        } catch (readError) {
          setPanelError(conflictError, `Den senaste molnversionen kunde inte hämtas: ${readError.message}`);
          setStatus("Konflikten väntar på åtgärd.", "conflict");
        }
      } else {
        setPanelError(conflictError, `Den lokala versionen kunde inte sparas: ${error.message}`);
        setStatus("Konflikten väntar på åtgärd.", "conflict");
      }
    } finally {
      operationInProgress = false;
      keepLocalButton.disabled = false;
      useCloudButton.disabled = false;
    }
  }

  async function useCloudVersion() {
    if (!conflict || !user || operationInProgress) return;
    const userId = user.id;
    const expectedGeneration = generation;
    const expectedSnapshot = conflict.remoteSnapshot;
    const expectedRow = conflict.remoteRow;
    const expectedLocal = conflict.localSnapshot;
    operationInProgress = true;
    keepLocalButton.disabled = true;
    useCloudButton.disabled = true;
    setPanelError(conflictError, "");

    try {
      const latestRow = await api.loadBudget();
      if (!isCurrent(userId, expectedGeneration)) return;
      const latestSnapshot = snapshotFromRow(latestRow);
      if (!latestRow || !latestSnapshot) {
        showFirstTransfer("Molnbudgeten saknas. Dina lokala uppgifter är bevarade.");
        return;
      }
      if (latestRow.id !== expectedRow.id || !sameSnapshot(latestSnapshot, expectedSnapshot)) {
        showConflict(localSnapshot(), latestRow);
        return;
      }

      const latestLocal = localSnapshot();
      if (!sameSnapshot(latestLocal, expectedLocal)) {
        showConflict(latestLocal, latestRow);
        return;
      }

      applyCloudVersion(latestSnapshot, latestRow, userId);
      ready = true;
    } catch (error) {
      if (!isCurrent(userId, expectedGeneration)) return;
      setPanelError(conflictError, `Molnversionen kunde inte hämtas: ${error.message}`);
      setStatus("Konflikten väntar på åtgärd.", "conflict");
    } finally {
      operationInProgress = false;
      keepLocalButton.disabled = false;
      useCloudButton.disabled = false;
    }
  }

  transferButton.addEventListener("click", transferLocalBudget);
  keepLocalButton.addEventListener("click", keepLocalVersion);
  useCloudButton.addEventListener("click", useCloudVersion);
  retryButton.addEventListener("click", () => {
    if (!navigator.onLine) {
      setStatus("Offline: lokala ändringar väntar på synkronisering.", "pending");
      return;
    }
    if (user) initializeForUser(user, true);
  });

  function hideInitialMismatch() {
    if (initialMismatchPanel) initialMismatchPanel.hidden = true;
  }

  if (useExcelButton) {
    useExcelButton.addEventListener("click", () => {
      hideInitialMismatch();
      runExcelSync("excel");
    });
  }

  if (useSupabaseButton) {
    useSupabaseButton.addEventListener("click", () => {
      hideInitialMismatch();
      runExcelSync("supabase");
    });
  }

  window.addEventListener("budgetchange", () => {
    if (firstTransferPending) {
      const snapshot = localSnapshot();
      if (snapshot) appendSummary(transferSummary, snapshot);
      return;
    }
    if (conflict) {
      const local = localSnapshot();
      if (local) {
        conflict.localSnapshot = local;
        appendSummary(localConflictSummary, local);
      }
      return;
    }
    if (!ready) {
      if (app.hasSavedLocalBudget() && (!baseline || !sameSnapshot(localSnapshot(), baseline))) {
        setStatus("Lokala ändringar bevaras tills molnet kan kontrolleras.", "pending");
      }
      return;
    }
    if (!baseline) return;
    if (sameSnapshot(localSnapshot(), baseline)) {
      setStatus("Synkroniserad", "success");
      return;
    }
    setStatus(navigator.onLine
      ? "Lokala ändringar väntar på synkronisering…"
      : "Offline: lokala ändringar väntar på synkronisering.", "pending");
    scheduleSync();
  });

  window.addEventListener("offline", () => {
    if (user && app.hasSavedLocalBudget() && (!baseline || !sameSnapshot(localSnapshot(), baseline))) {
      setStatus("Offline: lokala ändringar bevaras och väntar på synk.", "pending");
    }
  });
  window.addEventListener("online", () => {
    if (user) initializeForUser(user, true);
  });

  api.client.auth.onAuthStateChange((event, session) => {
    window.setTimeout(() => {
      if (!session?.user) {
        generation += 1;
        user = null;
        ready = false;
        baseline = null;
        conflict = null;
        firstTransferPending = false;
        initialization = null;
        pendingRealtimeRefresh = false;
        realtimeRevision += 1;
        if (syncTimer) window.clearTimeout(syncTimer);
        if (realtimeChannel) api.client.removeChannel(realtimeChannel);
        realtimeChannel = null;
        firstTransferPanel.hidden = true;
        conflictPanel.hidden = true;
        setStatus("Inte synkroniserad");
        return;
      }
      initializeForUser(session.user);
    }, 0);
  });

  api.client.auth.getSession()
    .then(({ data: { session }, error }) => {
      if (error) throw error;
      if (session?.user) initializeForUser(session.user);
    })
    .catch((error) => setStatus(`Inloggningssessionen kunde inte kontrolleras: ${error.message}`, "error"));
})();
