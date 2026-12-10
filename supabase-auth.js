(() => {
  const authScreen = document.querySelector("#auth-screen");
  const budgetApp = document.querySelector("#budget-app");
  const loginForm = document.querySelector("#login-form");
  const loginButton = document.querySelector("#login-button");
  const loginEmail = document.querySelector("#login-email");
  const loginPassword = document.querySelector("#login-password");
  const loginDescription = document.querySelector("#login-description");
  const authError = document.querySelector("#auth-error");
  const authHeading = document.querySelector("#auth-heading");
  const forgotPasswordLink = document.querySelector("#forgot-password-link");
  const resetRequestForm = document.querySelector("#password-reset-request-form");
  const resetEmail = document.querySelector("#reset-email");
  const resetRequestError = document.querySelector("#reset-request-error");
  const resetRequestSuccess = document.querySelector("#reset-request-success");
  const resetRequestButton = document.querySelector("#reset-request-button");
  const backToLoginLink = document.querySelector("#back-to-login-link");
  const newPasswordForm = document.querySelector("#new-password-form");
  const newPassword = document.querySelector("#new-password");
  const confirmPassword = document.querySelector("#confirm-password");
  const newPasswordError = document.querySelector("#new-password-error");
  const updatePasswordButton = document.querySelector("#update-password-button");
  const passwordUpdated = document.querySelector("#password-updated");
  const continueAfterPasswordUpdate = document.querySelector("#continue-after-password-update");
  const logoutButton = document.querySelector("#logout-button");
  const signedInEmail = document.querySelector("#signed-in-email");
  const config = window.BUDGET_SUPABASE_CONFIG;
  let currentSession = null;
  let recoveryMode = false;
  let passwordWasUpdated = false;

  function budgetConflictError() {
    const error = new Error("Molnbudgeten hann ändras på en annan enhet. Granska konflikten innan du sparar.");
    error.code = "BUDGET_CONFLICT";
    return error;
  }

  function showError(message, target = authError) {
    target.textContent = message;
    target.hidden = false;
  }

  function showSession(session) {
    currentSession = session;
    if (recoveryMode) {
      authScreen.hidden = false;
      budgetApp.hidden = true;
      loginForm.hidden = true;
      loginDescription.hidden = true;
      resetRequestForm.hidden = true;
      newPasswordForm.hidden = passwordWasUpdated;
      passwordUpdated.hidden = !passwordWasUpdated;
      authHeading.textContent = passwordWasUpdated ? "Lösenord ändrat" : "Välj nytt lösenord";
      return;
    }

    const isSignedIn = Boolean(session?.user);
    authScreen.hidden = isSignedIn;
    budgetApp.hidden = !isSignedIn;
    signedInEmail.textContent = isSignedIn ? session.user.email ?? "" : "";
    authHeading.textContent = "Logga in på Budget";
    loginForm.hidden = false;
    loginDescription.hidden = false;
    resetRequestForm.hidden = true;
    newPasswordForm.hidden = true;
    passwordUpdated.hidden = true;
    if (!isSignedIn) loginPassword.value = "";
  }

  function showPasswordRequest() {
    authHeading.textContent = "Glömt lösenord?";
    loginDescription.hidden = true;
    loginForm.hidden = true;
    resetRequestForm.hidden = false;
    newPasswordForm.hidden = true;
    passwordUpdated.hidden = true;
    resetEmail.value = loginEmail.value.trim();
    resetRequestError.hidden = true;
    resetRequestSuccess.hidden = true;
  }

  function showLogin() {
    recoveryMode = false;
    passwordWasUpdated = false;
    showSession(currentSession?.user ? currentSession : null);
    authError.hidden = true;
  }

  function recoveryRedirectUrl() {
    if (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1") {
      return "http://localhost:8000";
    }
    return `${window.location.origin}${window.location.pathname}`;
  }

  if (!config?.url || !config?.publishableKey) {
    showError("Ange Supabase URL och Publishable key i supabase-config.js.");
    loginButton.disabled = true;
    return;
  }

  if (!window.supabase?.createClient) {
    showError("Supabase-klienten kunde inte laddas. Kontrollera internetanslutningen och ladda om sidan.");
    loginButton.disabled = true;
    return;
  }

  let client;
  try {
    new URL(config.url);
    client = window.supabase.createClient(config.url, config.publishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  } catch (error) {
    showError(`Supabase-inställningarna är ogiltiga: ${error.message}`);
    loginButton.disabled = true;
    return;
  }

  window.budgetSupabase = {
    client,

    async loadBudget() {
      const { data: { session }, error: sessionError } = await client.auth.getSession();
      if (sessionError) throw sessionError;
      if (!session?.user) throw new Error("Du måste vara inloggad för att läsa budgeten.");

      const { data, error } = await client
        .from("budgets")
        .select("id, account_balance, categories")
        .eq("user_id", session.user.id)
        .limit(2);
      if (error) throw error;
      if (data.length > 1) throw new Error("Kontot har fler än en budgetpost. Ingen post lästes in.");
      return data[0] ?? null;
    },

    async saveBudget(accountBalance, categories, expectedRow = null, accountExpression = null) {
      const { data: { session }, error: sessionError } = await client.auth.getSession();
      if (sessionError) throw sessionError;
      if (!session?.user) throw new Error("Du måste vara inloggad för att spara budgeten.");

      const { data: existingBudgets, error: readError } = await client
        .from("budgets")
        .select("id, account_balance, categories")
        .eq("user_id", session.user.id)
        .limit(2);
      if (readError) throw readError;
      if (existingBudgets.length > 1) {
        throw new Error("Kontot har fler än en budgetpost. Ingen post skrevs.");
      }

      const budget = {
        account_balance: accountBalance,
        categories: [
          ...categories.map(({ name, amount, icon, expression }) => ({
            name,
            amount,
            icon,
            ...(typeof expression === "string" ? { expression } : {}),
          })),
          ...(typeof accountExpression === "string" && accountExpression.length > 0
            ? [{ _budgetMetadata: true, accountExpression }]
            : []),
        ],
      };

      if (expectedRow === null) {
        if (existingBudgets.length !== 0) throw budgetConflictError();

        const result = await client.from("budgets").insert(budget).select("id, account_balance, categories").single();
        if (result.error) {
          if (result.error.code === "23505") throw budgetConflictError();
          throw result.error;
        }
        return result.data;
      }

      if (existingBudgets.length !== 1 || existingBudgets[0].id !== expectedRow.id) {
        throw budgetConflictError();
      }

      const result = await client
        .from("budgets")
        .update(budget)
        .eq("id", expectedRow.id)
        .eq("account_balance", expectedRow.account_balance)
        .filter("categories", "eq", JSON.stringify(expectedRow.categories))
        .select("id, account_balance, categories")
        .maybeSingle();
      if (result.error) throw result.error;
      if (!result.data) throw budgetConflictError();
      return result.data;
    },
  };

  client.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") {
      recoveryMode = true;
      passwordWasUpdated = false;
      showSession(session);
      return;
    }
    if (event === "SIGNED_OUT") {
      recoveryMode = false;
      passwordWasUpdated = false;
      showSession(null);
      authError.textContent = "Du har loggats ut. Logga in igen för att fortsätta.";
      authError.hidden = false;
      return;
    }
    if (recoveryMode) {
      currentSession = session;
      return;
    }
    showSession(session);
  });

  client.auth.getSession()
    .then(({ data: { session }, error }) => {
      if (error) throw error;
      showSession(session);
    })
    .catch((error) => {
      showSession(null);
      showError(`Kunde inte kontrollera inloggningen: ${error.message}`);
    });

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    authError.hidden = true;
    loginButton.disabled = true;
    loginButton.textContent = "Loggar in…";

    try {
      const { error } = await client.auth.signInWithPassword({
        email: loginEmail.value.trim(),
        password: loginPassword.value,
      });
      if (error) showError(`Inloggningen misslyckades: ${error.message}`);
    } catch (error) {
      showError(`Kunde inte ansluta till Supabase: ${error.message}`);
    } finally {
      loginButton.disabled = false;
      loginButton.textContent = "Logga in";
    }
  });

  forgotPasswordLink.addEventListener("click", (event) => {
    event.preventDefault();
    showPasswordRequest();
  });

  backToLoginLink.addEventListener("click", (event) => {
    event.preventDefault();
    showLogin();
  });

  resetRequestForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    resetRequestError.hidden = true;
    resetRequestSuccess.hidden = true;
    resetRequestButton.disabled = true;
    resetRequestButton.textContent = "Skickar…";

    try {
      const { error } = await client.auth.resetPasswordForEmail(resetEmail.value.trim(), {
        redirectTo: recoveryRedirectUrl(),
      });
      if (error) {
        showError(`Kunde inte skicka återställningslänken: ${error.message}`, resetRequestError);
      } else {
        resetRequestSuccess.textContent = "Om adressen är registrerad skickas en återställningslänk dit.";
        resetRequestSuccess.hidden = false;
      }
    } catch (error) {
      showError(`Kunde inte ansluta till Supabase: ${error.message}`, resetRequestError);
    } finally {
      resetRequestButton.disabled = false;
      resetRequestButton.textContent = "Skicka återställningslänk";
    }
  });

  newPasswordForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    newPasswordError.hidden = true;
    if (newPassword.value !== confirmPassword.value) {
      showError("Lösenorden matchar inte.", newPasswordError);
      confirmPassword.focus();
      return;
    }

    updatePasswordButton.disabled = true;
    updatePasswordButton.textContent = "Sparar…";
    try {
      const { data, error } = await client.auth.updateUser({ password: newPassword.value });
      if (error) {
        showError(`Kunde inte ändra lösenordet: ${error.message}`, newPasswordError);
        return;
      }

      currentSession = data.session ?? currentSession;
      passwordWasUpdated = true;
      showSession(currentSession);
    } catch (error) {
      showError(`Kunde inte ansluta till Supabase: ${error.message}`, newPasswordError);
    } finally {
      updatePasswordButton.disabled = false;
      updatePasswordButton.textContent = "Spara nytt lösenord";
    }
  });

  continueAfterPasswordUpdate.addEventListener("click", () => {
    recoveryMode = false;
    passwordWasUpdated = false;
    showSession(currentSession);
  });

  logoutButton.addEventListener("click", async () => {
    logoutButton.disabled = true;
    try {
      const { error } = await client.auth.signOut();
      if (error) showError(`Utloggningen misslyckades: ${error.message}`);
    } catch (error) {
      showError(`Kunde inte logga ut: ${error.message}`);
    } finally {
      logoutButton.disabled = false;
    }
  });
})();
