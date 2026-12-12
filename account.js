import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

(() => {
  "use strict";

  const cfg = window.VOSI_CONFIG;
  const $ = id => document.getElementById(id);
  const accountDialog = $("accountDialog");
  const sellerDialog = $("sellerDialog");
  const authPanel = $("authPanel");
  const adminPanel = $("adminPanel");
  const sellerStatusPanel = $("sellerStatusPanel");
  const authMessage = $("authMessage");
  const sellerMessage = $("sellerMessage");
  let mode = "signin";
  let currentUser = null;
  let adminAccess = false;

  if (!cfg?.supabaseUrl || !cfg?.supabasePublishableKey) {
    $("accountBtn").disabled = true;
    $("sellerApplyBtn").disabled = true;
    console.error("Supabase public configuration is missing.");
    return;
  }

  const supabase = createClient(cfg.supabaseUrl, cfg.supabasePublishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });

  function message(target, text, isError = false) {
    target.textContent = text;
    target.classList.toggle("is-error", isError);
  }

  function openDialog(dialog) {
    if (!dialog.open) dialog.showModal();
  }

  function closeDialog(id) {
    const dialog = $(id);
    if (dialog?.open) dialog.close();
  }

  function setAuthMode(nextMode) {
    mode = nextMode;
    $("accountTitle").textContent = mode === "signin" ? "Sign in" : "Create your account";
    $("authSubmit").textContent = mode === "signin" ? "Sign in" : "Create account";
    $("authPassword").autocomplete = mode === "signin" ? "current-password" : "new-password";
    $("authModeToggle").textContent = mode === "signin"
      ? "New to VOSIVOSI? Create an account"
      : "Already registered? Sign in";
    message(authMessage, "");
  }

  async function loadAdminPanel() {
    if (!currentUser) return false;

    const { data, error } = await supabase.rpc("vosivosi_admin_list_sellers", {
      p_status: "pending"
    });

    if (error) {
      adminAccess = false;
      adminPanel.hidden = true;
      authPanel.hidden = false;
      return false;
    }

    adminAccess = true;
    authPanel.hidden = true;
    adminPanel.hidden = false;
    renderAdminSellers(data || []);
    return true;
  }


  async function loadSellerStatus() {
    if (!currentUser) return false;
    const { data, error } = await supabase.from("sellers")
      .select("business_name, city, status, applied_at, reviewed_at")
      .eq("user_id", currentUser.id).maybeSingle();
    if (error) {
      console.error("Could not load seller status:", error);
      sellerStatusPanel.hidden = true;
      return false;
    }
    if (!data) {
      sellerStatusPanel.hidden = true;
      return false;
    }
    authPanel.hidden = true;
    adminPanel.hidden = true;
    sellerStatusPanel.hidden = false;
    $("sellerStatusName").textContent = data.business_name || "Your shop";
    $("sellerStatusCity").textContent = data.city || "Not supplied";
    $("sellerStatusValue").textContent = data.status || "unknown";
    const states = {
      pending: ["Application under review", "Your application has been received. Your shop is not live yet."],
      approved: ["Your seller application is approved", "Your application has been approved. Seller dashboard and product listing tools are the next stage; your shop is not publicly live yet."],
      rejected: ["Application not approved", "Please contact Vosivosi support for further guidance."],
      suspended: ["Seller account suspended", "Please contact Vosivosi support."]
    };
    const state = states[data.status] || ["Seller account status", "Your application status is being reviewed."];
    $("sellerStatusTitle").textContent = state[0];
    $("sellerStatusIntro").textContent = state[1];
    $("sellerStatusDetail").textContent = data.reviewed_at
      ? "Last reviewed: " + new Date(data.reviewed_at).toLocaleString()
      : "Submitted: " + new Date(data.applied_at).toLocaleString();
    return true;
  }

  function renderAdminSellers(sellers) {
    const list = $("adminSellerList");
    list.replaceChildren();

    if (!sellers.length) {
      const empty = document.createElement("p");
      empty.className = "form-message";
      empty.textContent = "There are no pending seller applications.";
      list.appendChild(empty);
      return;
    }

    sellers.forEach(seller => {
      const card = document.createElement("article");
      card.className = "admin-seller";

      const title = document.createElement("h3");
      title.textContent = seller.business_name;
      const meta = document.createElement("p");
      meta.textContent = [
        seller.seller_type === "business" ? "Registered business" : "Individual",
        seller.city || "Location not supplied",
        seller.contact_email || "No email supplied",
        seller.phone || "No phone supplied"
      ].join(" · ");
      const description = document.createElement("p");
      description.textContent = seller.description || "No product description supplied.";
      const notes = document.createElement("textarea");
      notes.rows = 2;
      notes.maxLength = 1000;
      notes.placeholder = "Review note (required when rejecting)";
      const actions = document.createElement("div");
      actions.className = "admin-actions";

      ["approved", "rejected"].forEach(decision => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = decision === "approved" ? "admin-approve" : "admin-reject";
        button.textContent = decision === "approved" ? "Approve seller" : "Reject";
        button.addEventListener("click", async () => {
          if (decision === "rejected" && !notes.value.trim()) {
            message($("adminMessage"), "Add a reason before rejecting an application.", true);
            return;
          }
          button.disabled = true;
          const { error } = await supabase.rpc("vosivosi_admin_review_seller", {
            p_seller_id: seller.id,
            p_decision: decision,
            p_notes: notes.value.trim() || null
          });
          if (error) {
            message($("adminMessage"), error.message || "The review could not be saved.", true);
            button.disabled = false;
            return;
          }
          message($("adminMessage"), "Application " + decision + ". The audit event was recorded.");
          await loadAdminPanel();
        });
        actions.appendChild(button);
      });

      card.append(title, meta, description, notes, actions);
      list.appendChild(card);
    });
  }

  async function refreshAccount() {
    const { data } = await supabase.auth.getSession();
    currentUser = data.session?.user || null;

    const accountBtn = $("accountBtn");
    $("signOutBtn").hidden = !currentUser;
    $("adminSignOutBtn").hidden = !currentUser;
    if (currentUser) {
      accountBtn.replaceChildren(
        document.createTextNode("Hello, " + (currentUser.email || "there")),
        Object.assign(document.createElement("b"), { textContent: "Account & Orders" })
      );
    } else {
      accountBtn.replaceChildren(
        document.createTextNode("Hello, Sign in"),
        Object.assign(document.createElement("b"), { textContent: "Account & Orders" })
      );
    }
  }

  $("accountBtn").addEventListener("click", async () => {
    await refreshAccount();
    if (currentUser) {
      const isAdmin = await loadAdminPanel();
      if (!isAdmin && !(await loadSellerStatus())) {
        authPanel.hidden = false;
        adminPanel.hidden = true;
        sellerStatusPanel.hidden = true;
        message(authMessage, "Signed in as " + currentUser.email + ". Your account is active.");
      }
    } else {
      authPanel.hidden = false;
      adminPanel.hidden = true;
      setAuthMode("signin");
    }
    openDialog(accountDialog);
  });

  $("authModeToggle").addEventListener("click", () => {
    setAuthMode(mode === "signin" ? "signup" : "signin");
  });

  $("authForm").addEventListener("submit", async event => {
    event.preventDefault();
    const email = $("authEmail").value.trim();
    const password = $("authPassword").value;
    const submit = $("authSubmit");
    submit.disabled = true;
    message(authMessage, mode === "signin" ? "Signing in…" : "Creating your account…");

    const result = mode === "signin"
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({ email, password });

    submit.disabled = false;

    if (result.error) {
      message(authMessage, result.error.message, true);
      return;
    }

    if (mode === "signup" && !result.data.session) {
      message(authMessage, "Account created. Check your email to confirm your address, then sign in.");
      return;
    }

    await refreshAccount();
    const isAdmin = await loadAdminPanel();
    if (!isAdmin && !(await loadSellerStatus())) {
      authPanel.hidden = false;
      adminPanel.hidden = true;
      sellerStatusPanel.hidden = true;
      message(authMessage, "You're signed in. You can now submit a seller application.");
    }
  });

  $("signOutBtn").addEventListener("click", async () => {
    const { error } = await supabase.auth.signOut();
    if (error) {
      message(authMessage, error.message, true);
      return;
    }
    currentUser = null;
    adminAccess = false;
    await refreshAccount();
    authPanel.hidden = false;
    adminPanel.hidden = true;
    setAuthMode("signin");
    message(authMessage, "You have signed out.");
  });

  $("adminSignOutBtn").addEventListener("click", async () => {
    await supabase.auth.signOut();
    currentUser = null;
    adminAccess = false;
    await refreshAccount();
    adminPanel.hidden = true;
    authPanel.hidden = false;
    setAuthMode("signin");
    message(authMessage, "You have signed out.");
  });

  $("adminRefresh").addEventListener("click", loadAdminPanel);
  $("sellerStatusRefresh").addEventListener("click", loadSellerStatus);
  $("sellerStatusSignOut").addEventListener("click", async () => {
    const { error } = await supabase.auth.signOut();
    if (error) {
      $("sellerStatusDetail").textContent = error.message;
      return;
    }
    currentUser = null;
    await refreshAccount();
    sellerStatusPanel.hidden = true;
    authPanel.hidden = false;
    setAuthMode("signin");
    message(authMessage, "You have signed out.");
  });

  $("sellerApplyBtn").addEventListener("click", async () => {
    await refreshAccount();
    if (!currentUser) {
      setAuthMode("signin");
      authPanel.hidden = false;
      adminPanel.hidden = true;
      openDialog(accountDialog);
      message(authMessage, "Sign in or create an account before applying to sell.");
      return;
    }
    const isAdmin = await loadAdminPanel();
    if (!isAdmin && await loadSellerStatus()) {
      openDialog(accountDialog);
      return;
    }
    $("sellerEmail").value = currentUser.email || "";
    openDialog(sellerDialog);
  });

  $("sellerType").addEventListener("change", () => {
    $("sellerNameLabel").textContent =
      $("sellerType").value === "business" ? "Registered business name" : "Your name";
  });

  $("sellerForm").addEventListener("submit", async event => {
    event.preventDefault();
    await refreshAccount();
    if (!currentUser) {
      message(sellerMessage, "Your session has expired. Sign in again.", true);
      return;
    }

    const submit = $("sellerForm").querySelector('button[type="submit"]');
    submit.disabled = true;
    message(sellerMessage, "Submitting your application…");

    const name = $("sellerName").value.trim();
    const slugBase = name.toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 55) || "seller";
    const slug = slugBase + "-" + crypto.randomUUID().slice(0, 8);

    const { error } = await supabase.from("sellers").insert({
      user_id: currentUser.id,
      business_name: name,
      slug,
      seller_type: $("sellerType").value,
      contact_email: $("sellerEmail").value.trim(),
      phone: $("sellerPhone").value.trim(),
      city: $("sellerCity").value.trim(),
      description: $("sellerDescription").value.trim() || null
    });

    submit.disabled = false;

    if (error) {
      const text = error.code === "23505"
        ? "An application already exists for this account. Sign in to check its status."
        : error.message || "Your application could not be submitted.";
      message(sellerMessage, text, true);
      return;
    }

    message(sellerMessage, "Application received. It is pending review; your shop is not live yet.");
    $("sellerForm").reset();
    $("sellerNameLabel").textContent = "Your name";
  });

  document.querySelectorAll("[data-close]").forEach(button => {
    button.addEventListener("click", () => closeDialog(button.dataset.close));
  });

  [accountDialog, sellerDialog].forEach(dialog => {
    dialog.addEventListener("click", event => {
      if (event.target === dialog) dialog.close();
    });
  });

  supabase.auth.onAuthStateChange((_event, session) => {
    currentUser = session?.user || null;
    refreshAccount();
  });

  refreshAccount();
})();
