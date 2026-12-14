import { createClient } from "./vendor/supabase.js";
import { formatZmw, slugifyBase } from "./lib/vosivosi-shared.js";

(() => {
  "use strict";

  const cfg = window.VOSI_CONFIG;
  const $ = id => document.getElementById(id);
  const accountDialog = $("accountDialog");
  const sellerDialog = $("sellerDialog");
  const authPanel = $("authPanel");
  const buyerAccountPanel = $("buyerAccountPanel");
  const authMessage = $("authMessage");
  const sellerMessage = $("sellerMessage");

  // "signin" | "signup" | "reset_request" | "reset_update"
  let mode = "signin";
  let currentUser = null;
  let addresses = [];

  if (!cfg?.supabaseUrl || !cfg?.supabasePublishableKey) {
    if ($("accountBtn")) $("accountBtn").disabled = true;
    if ($("sellerApplyBtn")) $("sellerApplyBtn").disabled = true;
    console.error("Supabase public configuration is missing.");
    return;
  }

  const supabase = createClient(cfg.supabaseUrl, cfg.supabasePublishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });
  // The storefront checkout shares this authenticated Supabase client/session.
  window.VOSI_SUPABASE = supabase;

  function message(target, text, isError = false) {
    if (!target) return;
    target.textContent = text;
    target.classList.toggle("is-error", isError);
  }

  function friendlyAuthError(err, currentMode) {
    const raw = String(err?.message || "").toLowerCase();
    if (raw.includes("invalid login credentials")) {
      return "Incorrect email address or password.";
    }
    if (raw.includes("email not confirmed")) {
      return "Please confirm your email address via the link sent to your inbox before signing in.";
    }
    if (raw.includes("rate limit") || raw.includes("too many requests")) {
      return "Too many attempts. Please wait a few minutes before trying again.";
    }
    if (currentMode === "signup" && raw.includes("already registered")) {
      return "If this email is not yet registered, check your inbox or sign in directly.";
    }
    return "Authentication request could not be completed. Please check your details and try again.";
  }

  function openDialog(dialog) {
    if (dialog && !dialog.open) dialog.showModal();
  }

  function closeDialog(id) {
    const dialog = $(id);
    if (dialog?.open) dialog.close();
  }

  function setAuthMode(nextMode) {
    mode = nextMode;
    const emailGroup = $("authEmailGroup");
    const passwordGroup = $("authPasswordGroup");
    const emailInput = $("authEmail");
    const passwordInput = $("authPassword");
    const passwordLabel = $("authPasswordLabel");
    const forgotBtn = $("authForgotToggle");
    const toggleBtn = $("authModeToggle");

    if (mode === "signin") {
      $("accountTitle").textContent = "Sign in";
      $("authSubmit").textContent = "Sign in";
      if (emailGroup) emailGroup.hidden = false;
      if (passwordGroup) passwordGroup.hidden = false;
      if (emailInput) emailInput.required = true;
      if (passwordInput) {
        passwordInput.required = true;
        passwordInput.minLength = 8;
        passwordInput.autocomplete = "current-password";
      }
      if (passwordLabel) passwordLabel.textContent = "Password";
      if (forgotBtn) forgotBtn.hidden = false;
      if (toggleBtn) {
        toggleBtn.hidden = false;
        toggleBtn.textContent = "New to VOSIVOSI? Create an account";
      }
    } else if (mode === "signup") {
      $("accountTitle").textContent = "Create your account";
      $("authSubmit").textContent = "Create account";
      if (emailGroup) emailGroup.hidden = false;
      if (passwordGroup) passwordGroup.hidden = false;
      if (emailInput) emailInput.required = true;
      if (passwordInput) {
        passwordInput.required = true;
        passwordInput.minLength = 10;
        passwordInput.autocomplete = "new-password";
      }
      if (passwordLabel)
        passwordLabel.textContent = "Password (at least 10 characters)";
      if (forgotBtn) forgotBtn.hidden = true;
      if (toggleBtn) {
        toggleBtn.hidden = false;
        toggleBtn.textContent = "Already registered? Sign in";
      }
    } else if (mode === "reset_request") {
      $("accountTitle").textContent = "Reset your password";
      $("authSubmit").textContent = "Send password reset link";
      if (emailGroup) emailGroup.hidden = false;
      if (passwordGroup) passwordGroup.hidden = true;
      if (emailInput) emailInput.required = true;
      if (passwordInput) passwordInput.required = false;
      if (forgotBtn) forgotBtn.hidden = true;
      if (toggleBtn) {
        toggleBtn.hidden = false;
        toggleBtn.textContent = "Back to sign in";
      }
    } else if (mode === "reset_update") {
      $("accountTitle").textContent = "Choose a new password";
      $("authSubmit").textContent = "Update password";
      if (emailGroup) emailGroup.hidden = true;
      if (passwordGroup) passwordGroup.hidden = false;
      if (emailInput) emailInput.required = false;
      if (passwordInput) {
        passwordInput.required = true;
        passwordInput.minLength = 10;
        passwordInput.value = "";
        passwordInput.autocomplete = "new-password";
      }
      if (passwordLabel)
        passwordLabel.textContent = "New password (at least 10 characters)";
      if (forgotBtn) forgotBtn.hidden = true;
      if (toggleBtn) toggleBtn.hidden = true;
    }
    message(authMessage, "");
  }

  async function refreshAccount() {
    const { data, error } = await supabase.auth.getSession();
    if (error) console.error("Could not refresh account session:", error);
    currentUser = data?.session?.user || null;
    const accountBtn = $("accountBtn");
    if (accountBtn) {
      accountBtn.replaceChildren(
        document.createTextNode(currentUser ? "Hello, there" : "Hello, Sign in"),
        Object.assign(document.createElement("b"), {
          textContent: "Account & Orders"
        })
      );
    }
    return currentUser;
  }

  function setAccountTab(tab) {
    const tabs = [...document.querySelectorAll("[data-account-tab]")];
    tabs.forEach(button => {
      const active = button.dataset.accountTab === tab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", String(active));
      button.setAttribute("tabindex", active ? "0" : "-1");
    });
    $("buyerProfileView").hidden = tab !== "profile";
    $("buyerAddressesView").hidden = tab !== "addresses";
    $("buyerOrdersView").hidden = tab !== "orders";
    if (tab === "orders") loadBuyerOrders();
  }

  async function loadBuyerOrders() {
    if (!currentUser) return;
    const list = $("buyerOrderList");
    if (!list) return;
    list.replaceChildren();
    const loading = document.createElement("p");
    loading.className = "account-empty-state";
    loading.textContent = "Loading your orders…";
    list.append(loading);

    const { data, error } = await supabase
      .from("orders")
      .select(
        "id,order_number,amount,currency,status,payment_status,delivery_fee,delivery_quote_status,created_at,order_items(product_name,quantity,unit_price,line_total),seller_orders(order_number,status,payment_status,tracking_reference,updated_at,seller_order_items(product_name,quantity)),platform_order_fulfilments(order_number,status,payment_status,tracking_reference,updated_at)"
      )
      .order("created_at", { ascending: false })
      .limit(25);
    list.replaceChildren();
    if (error) {
      console.error("Buyer order history failed:", error);
      const failure = document.createElement("div");
      failure.className = "account-empty-state";
      failure.textContent = "Your orders could not be loaded. Please try again.";
      list.append(failure);
      return;
    }
    if (!data?.length) {
      const empty = document.createElement("div");
      empty.className = "account-empty-state";
      const heading = document.createElement("strong");
      heading.textContent = "No orders yet";
      const copy = document.createElement("p");
      copy.textContent =
        "Your VOSIVOSI purchases and delivery updates will appear here.";
      empty.append(heading, copy);
      list.append(empty);
      return;
    }

    const money = value => formatZmw(value, cfg.currency || "K");
    data.forEach(order => {
      const card = document.createElement("article");
      card.className = "buyer-order-card";
      const heading = document.createElement("div");
      heading.className = "buyer-order-heading";
      const number = document.createElement("strong");
      number.textContent = order.order_number;
      const date = document.createElement("span");
      date.textContent = new Date(order.created_at).toLocaleDateString();
      heading.append(number, date);

      const status = document.createElement("p");
      status.className = "buyer-order-status";
      status.textContent =
        "Order: " +
        order.status.replaceAll("_", " ") +
        " · Payment: " +
        order.payment_status.replaceAll("_", " ");
      const lines = document.createElement("ul");
      lines.className = "buyer-order-lines";
      (order.order_items || []).forEach(item => {
        const line = document.createElement("li");
        line.textContent =
          item.product_name + " × " + item.quantity + " · " + money(item.line_total);
        lines.append(line);
      });
      const total = document.createElement("strong");
      total.className = "buyer-order-total";
      total.textContent = "Products subtotal: " + money(order.amount);
      const delivery = document.createElement("p");
      delivery.className = "buyer-order-delivery";
      if (order.delivery_quote_status === "accepted") {
        delivery.textContent =
          "Delivery fee: " +
          money(order.delivery_fee) +
          " · Order total: " +
          money(Number(order.amount) + Number(order.delivery_fee)) +
          ". Payment setup is pending; you have not been charged.";
      } else if (order.delivery_quote_status === "quoted") {
        delivery.textContent =
          "Delivery quote: " +
          money(order.delivery_fee) +
          ". Review and accept this quote to proceed when payment becomes available.";
      } else {
        delivery.textContent =
          "Delivery fee and arrangements are still to be confirmed. No payment has been collected.";
      }
      card.append(heading, status, lines, total, delivery);

      const fulfilments = [
        ...(order.seller_orders || []).map(item => ({ ...item, kind: "Seller" })),
        ...(order.platform_order_fulfilments || []).map(item => ({
          ...item,
          kind: "VOSIVOSI"
        }))
      ];
      if (fulfilments.length) {
        const fulfilmentHeading = document.createElement("strong");
        fulfilmentHeading.className = "buyer-order-total";
        fulfilmentHeading.textContent = "Fulfilment updates";
        const fulfilmentList = document.createElement("ul");
        fulfilmentList.className = "buyer-order-lines";
        fulfilments.forEach(item => {
          const line = document.createElement("li");
          line.textContent =
            item.kind +
            " · " +
            item.order_number +
            " · " +
            item.status.replaceAll("_", " ") +
            " · payment " +
            item.payment_status +
            (item.tracking_reference
              ? " · Tracking: " + item.tracking_reference
              : "");
          fulfilmentList.append(line);
          (item.seller_order_items || []).forEach(product => {
            const detail = document.createElement("li");
            detail.textContent =
              "  " + product.product_name + " × " + product.quantity;
            fulfilmentList.append(detail);
          });
        });
        card.append(fulfilmentHeading, fulfilmentList);
      }

      if (order.status === "pending" && order.payment_status === "unpaid") {
        const orderActions = document.createElement("div");
        orderActions.className = "buyer-address-actions";

        if (order.delivery_quote_status === "quoted") {
          const accept = document.createElement("button");
          accept.type = "button";
          accept.className = "account-small-button";
          accept.textContent = "Accept delivery quote";
          accept.addEventListener("click", async () => {
            accept.disabled = true;
            const { error: quoteError } = await supabase.rpc(
              "vosivosi_buyer_accept_delivery_quote",
              {
                p_order_id: order.id
              }
            );
            if (quoteError) {
              console.error("Delivery quote acceptance failed:", quoteError);
              accept.disabled = false;
              message(
                $("buyerOrdersMessage"),
                "We couldn't accept the delivery quote. Please refresh and try again.",
                true
              );
              return;
            }
            message(
              $("buyerOrdersMessage"),
              "Delivery quote accepted. Payment is not yet available and no money has been collected."
            );
            await loadBuyerOrders();
          });
          orderActions.append(accept);
        }

        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "account-small-button";
        cancelBtn.textContent =
          order.delivery_quote_status === "quoted"
            ? "Decline quote & cancel"
            : "Cancel unpaid order";
        cancelBtn.addEventListener("click", async () => {
          cancelBtn.disabled = true;
          const { error: cancelError } = await supabase.rpc(
            "vosivosi_buyer_cancel_unpaid_order",
            {
              p_order_id: order.id,
              p_reason:
                order.delivery_quote_status === "quoted"
                  ? "Buyer declined delivery quote"
                  : "Buyer cancelled unpaid order"
            }
          );
          if (cancelError) {
            console.error("Order cancellation failed:", cancelError);
            cancelBtn.disabled = false;
            message(
              $("buyerOrdersMessage"),
              cancelError.message || "We couldn't cancel this order right now.",
              true
            );
            return;
          }
          message(
            $("buyerOrdersMessage"),
            "Your unpaid order was cancelled and reserved stock has been released."
          );
          await loadBuyerOrders();
        });
        orderActions.append(cancelBtn);
        card.append(orderActions);
      }
      list.append(card);
    });
  }

  window.VOSI_OPEN_ADD_ADDRESS = async function () {
    await refreshAccount();
    if (!currentUser) return false;
    await showBuyerDashboard();
    setAccountTab("addresses");
    openDialog(accountDialog);
    openAddressForm();
    return true;
  };

  window.VOSI_OPEN_ORDERS = async function () {
    await refreshAccount();
    if (currentUser) {
      await showBuyerDashboard();
      setAccountTab("orders");
    } else {
      buyerAccountPanel.hidden = true;
      authPanel.hidden = false;
      setAuthMode("signin");
      message(authMessage, "Sign in to view your orders.");
    }
    openDialog(accountDialog);
  };

  async function loadBuyerProfile() {
    if (!currentUser) return;
    const { data, error } = await supabase
      .from("profiles")
      .select("full_name, phone")
      .eq("id", currentUser.id)
      .maybeSingle();
    if (error) {
      message(
        $("buyerProfileMessage"),
        "We couldn't load your profile. Please try again.",
        true
      );
      console.error("Profile load failed:", error);
      return;
    }
    $("buyerFullName").value = data?.full_name || "";
    $("buyerPhone").value = data?.phone || "";
    $("buyerWelcome").textContent = data?.full_name
      ? "Hello, " + data.full_name.split(" ")[0]
      : "Your account";
    $("buyerEmail").textContent = currentUser.email || "";
  }

  async function saveBuyerProfile(event) {
    event.preventDefault();
    if (!currentUser) return;
    const button = $("buyerProfileSave");
    button.disabled = true;
    message($("buyerProfileMessage"), "Saving your details…");
    const fullName = $("buyerFullName").value.trim();
    const phone = $("buyerPhone").value.trim();
    const { error } = await supabase.from("profiles").upsert(
      {
        id: currentUser.id,
        full_name: fullName,
        phone: phone || null,
        updated_at: new Date().toISOString()
      },
      { onConflict: "id" }
    );
    button.disabled = false;
    if (error) {
      console.error("Profile save failed:", error);
      message(
        $("buyerProfileMessage"),
        "Your details could not be saved. Please check the fields and try again.",
        true
      );
      return;
    }
    $("buyerWelcome").textContent = "Hello, " + fullName.split(" ")[0];
    message($("buyerProfileMessage"), "Your details have been saved.");
  }

  function addressText(address) {
    return [
      address.address_line1,
      address.address_line2,
      address.city,
      address.province,
      "Zambia"
    ]
      .filter(Boolean)
      .join(", ");
  }

  function renderAddresses() {
    const list = $("buyerAddressList");
    list.replaceChildren();
    if (!addresses.length) {
      const empty = document.createElement("div");
      empty.className = "account-empty-state";
      const heading = document.createElement("strong");
      heading.textContent = "No delivery addresses saved";
      const copy = document.createElement("p");
      copy.textContent =
        "Add your home or work address to make future checkout quicker.";
      empty.append(heading, copy);
      list.append(empty);
      return;
    }
    addresses.forEach(address => {
      const card = document.createElement("article");
      card.className = "buyer-address-card";
      const heading = document.createElement("div");
      heading.className = "buyer-address-card-heading";
      const title = document.createElement("strong");
      title.textContent = address.label;
      heading.append(title);
      if (address.is_default) {
        const tag = document.createElement("span");
        tag.className = "address-default-tag";
        tag.textContent = "Default";
        heading.append(tag);
      }
      const recipient = document.createElement("p");
      recipient.textContent = address.recipient_name + " · " + address.phone;
      const location = document.createElement("p");
      location.textContent = addressText(address);
      card.append(heading, recipient, location);
      if (address.delivery_instructions) {
        const instructions = document.createElement("p");
        instructions.className = "address-instructions";
        instructions.textContent = "Delivery note: " + address.delivery_instructions;
        card.append(instructions);
      }
      const actions = document.createElement("div");
      actions.className = "buyer-address-actions";
      const edit = document.createElement("button");
      edit.type = "button";
      edit.textContent = "Edit";
      edit.addEventListener("click", () => openAddressForm(address));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Delete";
      const confirmDelete = () => deleteAddress(address.id, remove);
      remove.addEventListener("click", confirmDelete);
      actions.append(edit, remove);
      if (!address.is_default) {
        const makeDefault = document.createElement("button");
        makeDefault.type = "button";
        makeDefault.textContent = "Make default";
        makeDefault.addEventListener("click", () => setDefaultAddress(address.id));
        actions.append(makeDefault);
      }
      card.append(actions);
      list.append(card);
    });
  }

  async function loadAddresses() {
    if (!currentUser) return;
    const { data, error } = await supabase
      .from("buyer_addresses")
      .select(
        "id,label,recipient_name,phone,address_line1,address_line2,city,province,postal_code,delivery_instructions,is_default,created_at"
      )
      .eq("user_id", currentUser.id)
      .order("is_default", { ascending: false })
      .order("created_at", { ascending: false });
    if (error) {
      console.error("Address load failed:", error);
      message(
        $("buyerAddressMessage"),
        "Your addresses could not be loaded. Please refresh and try again.",
        true
      );
      return;
    }
    addresses = data || [];
    renderAddresses();
  }

  function resetAddressForm() {
    $("buyerAddressForm").reset();
    $("buyerAddressId").value = "";
    $("buyerAddressFormTitle").textContent = "Add delivery address";
    message($("buyerAddressMessage"), "");
  }

  function openAddressForm(address = null) {
    resetAddressForm();
    $("buyerAddressForm").hidden = false;
    if (address) {
      $("buyerAddressFormTitle").textContent = "Edit delivery address";
      $("buyerAddressId").value = address.id;
      $("buyerAddressLabel").value = address.label || "";
      $("buyerRecipient").value = address.recipient_name || "";
      $("buyerAddressPhone").value = address.phone || "";
      $("buyerAddressLine1").value = address.address_line1 || "";
      $("buyerAddressLine2").value = address.address_line2 || "";
      $("buyerAddressCity").value = address.city || "";
      $("buyerAddressProvince").value = address.province || "";
      $("buyerAddressPostal").value = address.postal_code || "";
      $("buyerAddressInstructions").value = address.delivery_instructions || "";
      $("buyerAddressDefault").checked = Boolean(address.is_default);
    } else {
      $("buyerAddressDefault").checked = addresses.length === 0;
      $("buyerRecipient").value = $("buyerFullName").value.trim();
      $("buyerAddressPhone").value = $("buyerPhone").value.trim();
    }
    $("buyerAddressForm").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  async function saveAddress(event) {
    event.preventDefault();
    if (!currentUser) return;
    const button = $("buyerAddressSave");
    button.disabled = true;
    message($("buyerAddressMessage"), "Saving address…");
    const id = $("buyerAddressId").value;
    const isDefault = $("buyerAddressDefault").checked;
    const previousDefault = addresses.find(a => a.is_default && a.id !== id);
    const record = {
      user_id: currentUser.id,
      label: $("buyerAddressLabel").value.trim(),
      recipient_name: $("buyerRecipient").value.trim(),
      phone: $("buyerAddressPhone").value.trim(),
      address_line1: $("buyerAddressLine1").value.trim(),
      address_line2: $("buyerAddressLine2").value.trim() || null,
      city: $("buyerAddressCity").value.trim(),
      province: $("buyerAddressProvince").value.trim() || null,
      postal_code: $("buyerAddressPostal").value.trim() || null,
      country_code: "ZM",
      delivery_instructions: $("buyerAddressInstructions").value.trim() || null,
      is_default: isDefault
    };

    if (isDefault && previousDefault) {
      const { error: clearError } = await supabase
        .from("buyer_addresses")
        .update({ is_default: false })
        .eq("id", previousDefault.id)
        .eq("user_id", currentUser.id);
      if (clearError) {
        button.disabled = false;
        message(
          $("buyerAddressMessage"),
          "We couldn't update your default address. Please try again.",
          true
        );
        return;
      }
    }

    const result = id
      ? await supabase
          .from("buyer_addresses")
          .update(record)
          .eq("id", id)
          .eq("user_id", currentUser.id)
      : await supabase.from("buyer_addresses").insert(record);

    if (result.error) {
      // Compensate by restoring previous default if insert/update failed
      if (isDefault && previousDefault) {
        await supabase
          .from("buyer_addresses")
          .update({ is_default: true })
          .eq("id", previousDefault.id)
          .eq("user_id", currentUser.id);
      }
      button.disabled = false;
      console.error("Address save failed:", result.error);
      message(
        $("buyerAddressMessage"),
        "The address could not be saved. Please review the details and try again.",
        true
      );
      return;
    }

    button.disabled = false;
    $("buyerAddressForm").hidden = true;
    resetAddressForm();
    await loadAddresses();
  }

  async function setDefaultAddress(id) {
    if (!currentUser) return;
    // Prefer atomic server RPC (F-13); fall back gracefully if migration is not yet deployed
    const { error: rpcError } = await supabase.rpc(
      "vosivosi_buyer_set_default_address",
      { p_address_id: id }
    );
    if (!rpcError) {
      await loadAddresses();
      return;
    }

    const previousDefault = addresses.find(a => a.is_default && a.id !== id);
    if (previousDefault) {
      const { error: clearError } = await supabase
        .from("buyer_addresses")
        .update({ is_default: false })
        .eq("id", previousDefault.id)
        .eq("user_id", currentUser.id);
      if (clearError) {
        console.error("Default address reset failed:", clearError);
        return;
      }
    }
    const { error } = await supabase
      .from("buyer_addresses")
      .update({ is_default: true })
      .eq("id", id)
      .eq("user_id", currentUser.id);
    if (error && previousDefault) {
      console.error("Default address update failed:", error);
      await supabase
        .from("buyer_addresses")
        .update({ is_default: true })
        .eq("id", previousDefault.id)
        .eq("user_id", currentUser.id);
    }
    await loadAddresses();
  }

  async function deleteAddress(id, button) {
    if (!currentUser) return;
    if (button.dataset.confirming !== "true") {
      button.dataset.confirming = "true";
      button.textContent = "Confirm delete?";
      setTimeout(() => {
        if (button.isConnected) {
          button.dataset.confirming = "false";
          button.textContent = "Delete";
        }
      }, 4000);
      return;
    }
    button.disabled = true;
    const { error } = await supabase
      .from("buyer_addresses")
      .delete()
      .eq("id", id)
      .eq("user_id", currentUser.id);
    if (error) {
      button.disabled = false;
      console.error("Address delete failed:", error);
      message(
        $("buyerAddressMessage"),
        "The address could not be deleted. Please try again.",
        true
      );
      return;
    }
    await loadAddresses();
  }

  async function loadSellerStatus() {
    if (!currentUser) return false;
    const { data, error } = await supabase
      .from("sellers")
      .select("business_name, city, status")
      .eq("user_id", currentUser.id)
      .maybeSingle();
    if (error) {
      console.error("Could not load seller status:", error);
      $("buyerSellerStatus").hidden = true;
      $("buyerApplySeller").hidden = false;
      return false;
    }
    if (!data) {
      $("buyerSellerStatus").hidden = true;
      $("buyerApplySeller").hidden = false;
      return false;
    }
    $("buyerSellerStatus").hidden = false;
    $("buyerApplySeller").hidden = true;
    const statusText = {
      pending: "Application under review. Your shop is not live yet.",
      approved: "Your seller application is approved.",
      rejected:
        "Your application was not approved. Contact VOSIVOSI support for guidance.",
      suspended: "Your seller account is suspended. Contact VOSIVOSI support."
    };
    $("buyerSellerSummary").textContent =
      (data.business_name || "Your shop") +
      " · " +
      (data.city || "Zambia") +
      " · " +
      (statusText[data.status] || "Status: " + data.status);
    $("sellerDashboardLink").hidden = data.status !== "approved";
    return true;
  }

  async function showBuyerDashboard() {
    if (!currentUser) return;
    authPanel.hidden = true;
    $("sellerStatusPanel").hidden = true;
    buyerAccountPanel.hidden = false;
    setAccountTab("profile");
    await Promise.all([loadBuyerProfile(), loadAddresses(), loadSellerStatus()]);
  }

  $("accountBtn")?.addEventListener("click", async () => {
    await refreshAccount();
    if (currentUser && mode !== "reset_update") {
      await showBuyerDashboard();
    } else if (mode !== "reset_update") {
      buyerAccountPanel.hidden = true;
      authPanel.hidden = false;
      setAuthMode("signin");
    }
    openDialog(accountDialog);
  });

  $("authModeToggle")?.addEventListener("click", () => {
    if (mode === "reset_request") {
      setAuthMode("signin");
    } else {
      setAuthMode(mode === "signin" ? "signup" : "signin");
    }
  });

  $("authForgotToggle")?.addEventListener("click", () => {
    setAuthMode("reset_request");
  });

  $("authForm")?.addEventListener("submit", async event => {
    event.preventDefault();
    const email = $("authEmail").value.trim();
    const password = $("authPassword").value;
    const submit = $("authSubmit");
    submit.disabled = true;

    if (mode === "reset_request") {
      message(authMessage, "Requesting password reset link…");
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: window.location.origin + "/"
      });
      submit.disabled = false;
      if (error) {
        message(authMessage, friendlyAuthError(error, mode), true);
        return;
      }
      // Generic response prevents account enumeration
      message(
        authMessage,
        "If an account exists for that email address, a password reset link has been sent."
      );
      return;
    }

    if (mode === "reset_update") {
      if (password.length < 10) {
        submit.disabled = false;
        message(authMessage, "Choose a password of at least 10 characters.", true);
        return;
      }
      message(authMessage, "Updating your password…");
      const { error } = await supabase.auth.updateUser({ password });
      submit.disabled = false;
      if (error) {
        message(
          authMessage,
          error.message ||
            "Could not update password. Try requesting a new reset link.",
          true
        );
        return;
      }
      setAuthMode("signin");
      await refreshAccount();
      if (currentUser) {
        await showBuyerDashboard();
      } else {
        message(authMessage, "Your password has been updated. Please sign in.");
      }
      return;
    }

    message(
      authMessage,
      mode === "signin" ? "Signing in…" : "Creating your account…"
    );
    const result =
      mode === "signin"
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({ email, password });
    submit.disabled = false;
    if (result.error) {
      message(authMessage, friendlyAuthError(result.error, mode), true);
      return;
    }
    if (mode === "signup" && !result.data.session) {
      message(
        authMessage,
        "Account created. Check your email to confirm your address, then sign in."
      );
      return;
    }
    await refreshAccount();
    if (currentUser) await showBuyerDashboard();
  });

  $("buyerProfileForm")?.addEventListener("submit", saveBuyerProfile);

  const tabButtons = [...document.querySelectorAll("[data-account-tab]")];
  tabButtons.forEach((button, index) => {
    button.addEventListener("click", () => setAccountTab(button.dataset.accountTab));
    button.addEventListener("keydown", event => {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      event.preventDefault();
      const delta = event.key === "ArrowRight" ? 1 : -1;
      const next =
        tabButtons[(index + delta + tabButtons.length) % tabButtons.length];
      setAccountTab(next.dataset.accountTab);
      next.focus();
    });
  });

  $("addBuyerAddress")?.addEventListener("click", () => openAddressForm());
  $("buyerAddressForm")?.addEventListener("submit", saveAddress);
  $("buyerAddressCancel")?.addEventListener("click", () => {
    $("buyerAddressForm").hidden = true;
    resetAddressForm();
  });

  async function signOut() {
    const { error } = await supabase.auth.signOut();
    if (error) {
      message(authMessage, "We couldn't sign you out. Please try again.", true);
      return;
    }
    currentUser = null;
    addresses = [];
    $("buyerOrderList")?.replaceChildren();
    $("buyerAddressList")?.replaceChildren();
    await refreshAccount();
    buyerAccountPanel.hidden = true;
    authPanel.hidden = false;
    setAuthMode("signin");
    message(authMessage, "You have signed out.");
  }
  $("signOutBtn")?.addEventListener("click", signOut);

  $("buyerApplySeller")?.addEventListener("click", async () => {
    await refreshAccount();
    if (!currentUser) return;
    if (await loadSellerStatus()) return;
    $("sellerEmail").value = currentUser.email || "";
    openDialog(sellerDialog);
  });

  $("sellerApplyBtn")?.addEventListener("click", async () => {
    await refreshAccount();
    if (!currentUser) {
      buyerAccountPanel.hidden = true;
      authPanel.hidden = false;
      setAuthMode("signin");
      openDialog(accountDialog);
      message(authMessage, "Sign in or create an account before applying to sell.");
      return;
    }
    if (await loadSellerStatus()) {
      await showBuyerDashboard();
      openDialog(accountDialog);
      return;
    }
    $("sellerEmail").value = currentUser.email || "";
    openDialog(sellerDialog);
  });

  $("sellerType")?.addEventListener("change", () => {
    $("sellerNameLabel").textContent =
      $("sellerType").value === "business"
        ? "Registered business name"
        : "Your name";
  });

  $("sellerForm")?.addEventListener("submit", async event => {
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
    const slugBase = slugifyBase(name, 55, "seller");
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
      const text =
        error.code === "23505"
          ? "An application already exists for this account. Sign in to check its status."
          : error.message || "Your application could not be submitted.";
      message(sellerMessage, text, true);
      return;
    }
    message(
      sellerMessage,
      "Application received. It is pending review; your shop is not live yet."
    );
    $("sellerForm").reset();
    $("sellerNameLabel").textContent = "Your name";
    closeDialog("sellerDialog");
    await showBuyerDashboard();
    openDialog(accountDialog);
  });

  document.querySelectorAll("[data-close]").forEach(button => {
    button.addEventListener("click", () => closeDialog(button.dataset.close));
  });
  [accountDialog, sellerDialog].forEach(dialog => {
    dialog?.addEventListener("click", event => {
      if (event.target === dialog) dialog.close();
    });
  });

  supabase.auth.onAuthStateChange((event, session) => {
    currentUser = session?.user || null;
    const accountBtn = $("accountBtn");
    if (accountBtn) {
      accountBtn.replaceChildren(
        document.createTextNode(currentUser ? "Hello, there" : "Hello, Sign in"),
        Object.assign(document.createElement("b"), {
          textContent: "Account & Orders"
        })
      );
    }

    if (event === "PASSWORD_RECOVERY") {
      buyerAccountPanel.hidden = true;
      authPanel.hidden = false;
      setAuthMode("reset_update");
      openDialog(accountDialog);
      message(authMessage, "Enter a new password for your VOSIVOSI account.");
    } else if (!currentUser && accountDialog?.open && mode !== "reset_update") {
      addresses = [];
      buyerAccountPanel.hidden = true;
      authPanel.hidden = false;
      setAuthMode("signin");
    }
  });

  refreshAccount();
})();
