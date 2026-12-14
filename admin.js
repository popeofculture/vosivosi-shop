import { createClient } from "./vendor/supabase.js";
import {
  formatZmw,
  sanitizeProductImageUrls,
  extractProductImageStoragePath,
  slugifyBase
} from "./lib/vosivosi-shared.js";

(() => {
  "use strict";

  const cfg = window.VOSI_CONFIG;
  const $ = id => document.getElementById(id);
  const login = $("adminLoginPanel");
  const workspace = $("adminWorkspace");
  const authMsg = $("adminAuthMessage");
  const adminMsg = $("adminMessage");
  const payoutMsg = $("adminPayoutMessage");
  const reviewMsg = $("productReviewMessage");
  const platformMsg = $("platformMessage");

  if (!cfg?.supabaseUrl || !cfg?.supabasePublishableKey) {
    $("adminLoginButton").disabled = true;
    authMsg.textContent = "Administration is temporarily unavailable.";
    return;
  }

  const db = createClient(cfg.supabaseUrl, cfg.supabasePublishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });

  let platformProducts = [];
  let platformDraftImages = [];
  let platformRemovedImages = [];
  let authMode = "signin"; // "signin" | "mfa" | "reset_request" | "reset_update"
  let pendingMfaFactorId = null;

  function msg(el, v, e = false) {
    if (!el) return;
    el.textContent = v;
    el.classList.toggle("is-error", e);
  }

  function el(tag, cls, txt) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt !== undefined) n.textContent = txt;
    return n;
  }

  const money = v => formatZmw(v, cfg.currency || "K");

  function clearSensitiveDom() {
    platformProducts = [];
    platformDraftImages = [];
    platformRemovedImages = [];
    [
      "adminSellerList",
      "adminOrderList",
      "productReviewList",
      "productReviewAudit",
      "platformProductList",
      "platformMovementList",
      "adminPayoutList"
    ].forEach(id => {
      $(id)?.replaceChildren();
    });
  }

  function setAdminAuthMode(nextMode) {
    authMode = nextMode;
    const emailWrap = $("adminEmailWrap");
    const passwordWrap = $("adminPasswordWrap");
    const mfaWrap = $("adminMfaWrap");
    const emailInput = $("adminEmail");
    const passwordInput = $("adminPassword");
    const mfaInput = $("adminMfaCode");
    const forgotBtn = $("adminForgotBtn");

    if (authMode === "signin") {
      $("adminAuthHeading").textContent = "Administrator sign in";
      $("adminAuthIntro").textContent =
        "This workspace is restricted to the authorised VOSIVOSI administrator.";
      $("adminLoginButton").textContent = "Sign in securely";
      emailWrap.hidden = false;
      passwordWrap.hidden = false;
      mfaWrap.hidden = true;
      emailInput.required = true;
      passwordInput.required = true;
      passwordInput.minLength = 8;
      mfaInput.required = false;
      mfaInput.value = "";
      forgotBtn.hidden = false;
      forgotBtn.textContent = "Forgot administrator password?";
    } else if (authMode === "mfa") {
      $("adminAuthHeading").textContent = "Two-factor verification";
      $("adminAuthIntro").textContent =
        "Enter the 6-digit code from your authenticator app to unlock administration.";
      $("adminLoginButton").textContent = "Verify code";
      emailWrap.hidden = true;
      passwordWrap.hidden = true;
      mfaWrap.hidden = false;
      emailInput.required = false;
      passwordInput.required = false;
      mfaInput.required = true;
      mfaInput.value = "";
      forgotBtn.hidden = true;
    } else if (authMode === "reset_request") {
      $("adminAuthHeading").textContent = "Reset administrator password";
      $("adminAuthIntro").textContent =
        "Enter your administrator email address to receive a password recovery link.";
      $("adminLoginButton").textContent = "Send recovery link";
      emailWrap.hidden = false;
      passwordWrap.hidden = true;
      mfaWrap.hidden = true;
      emailInput.required = true;
      passwordInput.required = false;
      mfaInput.required = false;
      forgotBtn.hidden = false;
      forgotBtn.textContent = "Back to sign in";
    } else if (authMode === "reset_update") {
      $("adminAuthHeading").textContent = "Choose a new administrator password";
      $("adminAuthIntro").textContent =
        "Set a strong password of at least 12 characters.";
      $("adminLoginButton").textContent = "Update password";
      emailWrap.hidden = true;
      passwordWrap.hidden = false;
      mfaWrap.hidden = true;
      emailInput.required = false;
      passwordInput.required = true;
      passwordInput.minLength = 12;
      passwordInput.value = "";
      mfaInput.required = false;
      forgotBtn.hidden = true;
    }
    msg(authMsg, "");
  }

  async function ensureMfaIfEnrolled() {
    if (!db.auth.mfa) return true;
    const { data, error } = await db.auth.mfa.getAuthenticatorAssuranceLevel();
    if (error) return true;
    if (data?.nextLevel === "aal2" && data?.currentLevel !== "aal2") {
      const factors = await db.auth.mfa.listFactors();
      const totp = factors.data?.totp?.[0];
      if (totp) {
        pendingMfaFactorId = totp.id;
        workspace.hidden = true;
        login.hidden = false;
        setAdminAuthMode("mfa");
        return false;
      }
    }
    return true;
  }

  async function loadOrders() {
    const list = $("adminOrderList");
    list.replaceChildren(el("p", "admin-muted", "Loading customer orders…"));
    const { data, error } = await db.rpc("vosivosi_admin_list_orders", {
      p_status: $("adminOrderFilter").value
    });
    if (error) {
      list.replaceChildren();
      msg(
        $("adminOrderMessage"),
        "Orders could not be loaded: " + error.message,
        true
      );
      return;
    }
    list.replaceChildren();
    msg($("adminOrderMessage"), "");
    if (!data?.length) {
      list.append(el("p", "admin-muted", "No orders match this filter."));
      return;
    }
    (data || []).forEach(o => {
      const card = el("article", "admin-seller");
      const title = el("h3", "", o.order_number + " · " + money(o.amount));
      const meta = el(
        "p",
        "admin-meta",
        o.customer_name +
          " · " +
          o.customer_email +
          " · " +
          o.customer_phone +
          " · " +
          new Date(o.created_at).toLocaleString()
      );
      const status = el(
        "p",
        "admin-meta",
        "Order: " +
          o.status +
          " · Payment: " +
          o.payment_status +
          " · Delivery quote: " +
          o.delivery_quote_status
      );
      const address = o.delivery_address_snapshot || {};
      const addressLine = [
        address.recipient_name,
        address.phone,
        address.address_line1,
        address.address_line2,
        address.city,
        address.province,
        "Zambia"
      ]
        .filter(Boolean)
        .join(", ");
      const delivery = el(
        "p",
        "admin-meta",
        "Deliver to: " + (addressLine || "No address snapshot")
      );
      const itemList = el("div", "admin-meta");
      (o.items || []).forEach(item =>
        itemList.append(
          el(
            "p",
            "admin-meta",
            item.product_name +
              " × " +
              item.quantity +
              " · " +
              money(item.line_total) +
              " · " +
              item.seller_name
          )
        )
      );
      const fulfilments = el("div", "admin-meta");
      if (o.seller_fulfilments?.length) {
        o.seller_fulfilments.forEach(x => {
          const kind =
            x.fulfilment_type === "platform"
              ? "VOSIVOSI fulfilment "
              : "Seller fulfilment ";
          fulfilments.append(
            el(
              "p",
              "admin-meta",
              kind +
                x.order_number +
                " · " +
                x.seller_name +
                " · " +
                x.status +
                " · payment " +
                x.payment_status
            )
          );
          if (
            x.fulfilment_type === "platform" &&
            x.payment_status === "paid" &&
            ["confirmed", "processing", "shipped"].includes(x.status)
          ) {
            const next =
              x.status === "confirmed"
                ? "processing"
                : x.status === "processing"
                  ? "shipped"
                  : "delivered";
            const label =
              next === "processing"
                ? "Start VOSIVOSI fulfilment"
                : next === "shipped"
                  ? "Mark VOSIVOSI order dispatched"
                  : "Mark VOSIVOSI order delivered";

            if (next === "shipped") {
              const trackWrap = el("div", "inline-tracking-form");
              const trackInput = el("input");
              trackInput.type = "text";
              trackInput.maxLength = 120;
              trackInput.placeholder = "Courier / tracking reference";
              trackInput.setAttribute(
                "aria-label",
                "Tracking reference for " + x.order_number
              );
              const action = el("button", "admin-approve", label);
              action.type = "button";
              action.addEventListener("click", async () => {
                const tracking = trackInput.value.trim();
                if (!tracking) {
                  msg(
                    $("adminOrderMessage"),
                    "Enter the courier or delivery tracking reference before dispatch.",
                    true
                  );
                  trackInput.focus();
                  return;
                }
                action.disabled = true;
                const { error: fulfilmentError } = await db.rpc(
                  "vosivosi_admin_update_platform_fulfilment",
                  {
                    p_fulfilment_id: x.id,
                    p_new_status: next,
                    p_tracking_reference: tracking,
                    p_note: null
                  }
                );
                if (fulfilmentError) {
                  msg($("adminOrderMessage"), fulfilmentError.message, true);
                  action.disabled = false;
                  return;
                }
                msg($("adminOrderMessage"), "VOSIVOSI fulfilment status updated.");
                await loadOrders();
              });
              trackWrap.append(trackInput, action);
              fulfilments.append(trackWrap);
            } else {
              const action = el("button", "admin-approve", label);
              action.type = "button";
              action.addEventListener("click", async () => {
                action.disabled = true;
                const { error: fulfilmentError } = await db.rpc(
                  "vosivosi_admin_update_platform_fulfilment",
                  {
                    p_fulfilment_id: x.id,
                    p_new_status: next,
                    p_tracking_reference: null,
                    p_note: null
                  }
                );
                if (fulfilmentError) {
                  msg($("adminOrderMessage"), fulfilmentError.message, true);
                  action.disabled = false;
                  return;
                }
                msg($("adminOrderMessage"), "VOSIVOSI fulfilment status updated.");
                await loadOrders();
              });
              const actionWrap = el("div", "admin-actions");
              actionWrap.append(action);
              fulfilments.append(actionWrap);
            }
          }
        });
      } else {
        fulfilments.append(
          el(
            "p",
            "admin-muted",
            "No seller or platform fulfilment has been generated for this order."
          )
        );
      }
      card.append(title, meta, status, delivery, itemList, fulfilments);
      if (o.delivery_quote_status === "accepted") {
        card.append(
          el(
            "p",
            "admin-meta",
            "Delivery fee: " +
              money(o.delivery_fee) +
              " · Order total: " +
              money(Number(o.amount) + Number(o.delivery_fee))
          )
        );
      } else if (o.delivery_quote_status === "quoted") {
        card.append(
          el(
            "p",
            "admin-meta",
            "Delivery quote issued: " +
              money(o.delivery_fee) +
              " · Awaiting buyer acceptance."
          )
        );
      }
      if (
        o.status === "pending" &&
        o.payment_status === "unpaid" &&
        o.delivery_quote_status === "pending"
      ) {
        const form = el("div", "admin-form");
        const feeLabel = el("label", "", "Delivery fee (ZMW)");
        const fee = document.createElement("input");
        fee.type = "number";
        fee.min = "0";
        fee.max = "100000";
        fee.step = "0.01";
        fee.value = "0.00";
        fee.required = true;
        feeLabel.append(fee);
        const noteLabel = el("label", "", "Delivery quote explanation");
        const note = document.createElement("textarea");
        note.rows = 2;
        note.maxLength = 1000;
        note.placeholder =
          "Coverage, courier or collection details. Explain the quote.";
        note.required = true;
        noteLabel.append(note);
        const actions = el("div", "admin-actions wide");
        const issue = el("button", "admin-approve", "Issue delivery quote");
        issue.type = "button";
        issue.addEventListener("click", async () => {
          const amount = Number(fee.value);
          const explanation = note.value.trim();
          if (
            !Number.isFinite(amount) ||
            amount < 0 ||
            amount > 100000 ||
            explanation.length < 3
          ) {
            msg(
              $("adminOrderMessage"),
              "Enter a valid delivery fee and explain the delivery arrangement.",
              true
            );
            return;
          }
          issue.disabled = true;
          const { error: quoteError } = await db.rpc(
            "vosivosi_admin_set_delivery_quote",
            {
              p_order_id: o.id,
              p_delivery_fee: amount,
              p_note: explanation
            }
          );
          if (quoteError) {
            msg($("adminOrderMessage"), quoteError.message, true);
            issue.disabled = false;
            return;
          }
          msg(
            $("adminOrderMessage"),
            "Delivery quote issued for " +
              o.order_number +
              ". The buyer can review it in their account."
          );
          await loadOrders();
        });
        actions.append(issue);
        form.append(feeLabel, noteLabel, actions);
        card.append(form);
      }
      list.append(card);
    });
  }

  async function load() {
    if (!(await ensureMfaIfEnrolled())) return false;

    const { data, error } = await db.rpc("vosivosi_admin_list_sellers", {
      p_status: "pending"
    });
    if (error) {
      clearSensitiveDom();
      workspace.hidden = true;
      login.hidden = false;
      setAdminAuthMode("signin");
      msg(authMsg, "This account is not authorised to access administration.", true);
      return false;
    }
    login.hidden = true;
    workspace.hidden = false;
    renderSellers(data || []);
    await Promise.all([
      loadPayouts(),
      loadCategories(),
      loadProductReviews(),
      loadProductAudit(),
      loadOrders()
    ]);
    await loadPlatformProducts();
    await loadPlatformMovements();
    return true;
  }

  function renderSellers(sellers) {
    const list = $("adminSellerList");
    list.replaceChildren();
    if (!sellers.length) {
      list.append(
        el("p", "admin-muted", "There are no pending seller applications.")
      );
      return;
    }
    sellers.forEach(s => {
      const card = el("article", "admin-seller");
      const title = el("h3", "", s.business_name || "Seller application");
      const meta = el(
        "p",
        "admin-meta",
        [
          s.seller_type === "business" ? "Registered business" : "Individual",
          s.city || "Location not supplied",
          s.contact_email || "No email supplied",
          s.phone || "No phone supplied"
        ].join(" · ")
      );
      const desc = el(
        "p",
        "admin-meta",
        s.description || "No product description supplied."
      );
      const notes = document.createElement("textarea");
      notes.rows = 2;
      notes.maxLength = 1000;
      notes.placeholder = "Review note (required when rejecting)";
      notes.setAttribute(
        "aria-label",
        "Review note for " + (s.business_name || "seller")
      );
      const actions = el("div", "admin-actions");
      ["approved", "rejected"].forEach(decision => {
        const b = el(
          "button",
          decision === "approved" ? "admin-approve" : "admin-reject",
          decision === "approved" ? "Approve seller" : "Reject"
        );
        b.type = "button";
        b.addEventListener("click", async () => {
          if (decision === "rejected" && !notes.value.trim()) {
            msg(adminMsg, "Add a reason before rejecting an application.", true);
            return;
          }
          b.disabled = true;
          const { error } = await db.rpc("vosivosi_admin_review_seller", {
            p_seller_id: s.id,
            p_decision: decision,
            p_notes: notes.value.trim() || null
          });
          if (error) {
            msg(adminMsg, error.message, true);
            b.disabled = false;
            return;
          }
          msg(
            adminMsg,
            "Application " + decision + ". The audit event was recorded."
          );
          await load();
        });
        actions.append(b);
      });
      card.append(title, meta, desc, notes, actions);
      list.append(card);
    });
  }

  async function loadPayouts() {
    const list = $("adminPayoutList");
    list.replaceChildren(el("p", "admin-muted", "Loading payout requests…"));
    const { data, error } = await db.rpc("vosivosi_admin_list_payouts", {
      p_status: "all"
    });
    if (error) {
      list.replaceChildren();
      msg(payoutMsg, error.message, true);
      return;
    }
    list.replaceChildren();
    const pending = (data || []).filter(p =>
      ["pending", "approved"].includes(p.status)
    );
    if (!pending.length) {
      list.append(
        el("p", "admin-muted", "There are no pending or approved payout requests.")
      );
      return;
    }
    pending.forEach(p => {
      const card = el("article", "admin-seller");
      const title = el(
        "h3",
        "",
        money(p.amount) + " · " + p.payout_method.replaceAll("_", " ")
      );
      const meta = el(
        "p",
        "admin-meta",
        "Seller " +
          p.seller_id +
          " · " +
          p.status +
          " · " +
          new Date(p.requested_at).toLocaleString()
      );
      const account = el(
        "p",
        "admin-meta",
        "Payee: " + p.account_name + " · Destination: " + p.account_identifier
      );
      const note = el("p", "admin-meta", p.seller_note || "No seller note.");
      const adminNote = document.createElement("textarea");
      adminNote.rows = 2;
      adminNote.maxLength = 1000;
      adminNote.placeholder =
        "Admin note / transfer reference (required when rejecting)";
      adminNote.setAttribute("aria-label", "Admin note for payout " + p.id);
      const actions = el("div", "admin-actions");
      (p.status === "pending" ? ["approved", "rejected"] : ["paid"]).forEach(
        decision => {
          const b = el(
            "button",
            decision === "rejected" ? "admin-reject" : "admin-approve",
            decision === "approved"
              ? "Approve payout"
              : decision === "paid"
                ? "Mark paid"
                : "Reject payout"
          );
          b.type = "button";
          b.addEventListener("click", async () => {
            if (decision === "rejected" && !adminNote.value.trim()) {
              msg(payoutMsg, "A reason is required when rejecting a payout.", true);
              return;
            }
            b.disabled = true;
            const { error } = await db.rpc("vosivosi_admin_review_payout", {
              p_request_id: p.id,
              p_decision: decision,
              p_notes: adminNote.value.trim() || null
            });
            if (error) {
              msg(payoutMsg, error.message, true);
              b.disabled = false;
              return;
            }
            msg(payoutMsg, "Payout " + decision + ". Audit history updated.");
            await loadPayouts();
          });
          actions.append(b);
        }
      );
      card.append(title, meta, account, note, adminNote, actions);
      list.append(card);
    });
  }

  async function loadCategories() {
    const { data, error } = await db
      .from("categories")
      .select("id,name")
      .eq("is_active", true)
      .order("sort_order")
      .order("name");
    if (error) {
      msg(platformMsg, "Categories could not be loaded: " + error.message, true);
      return;
    }
    const select = $("platformCategory");
    select.replaceChildren(new Option("Choose category", ""));
    (data || []).forEach(c => select.add(new Option(c.name, c.id)));
  }

  async function loadProductReviews() {
    const status = $("productReviewFilter").value;
    const { data, error } = await db.rpc("vosivosi_admin_list_product_reviews", {
      p_status: status
    });
    const list = $("productReviewList");
    list.replaceChildren();
    if (error) {
      msg(reviewMsg, error.message, true);
      return;
    }
    msg(reviewMsg, (data || []).length + " product record(s) in this view.");
    if (!data?.length) {
      list.append(el("p", "admin-muted", "No products match this review filter."));
      return;
    }
    data.forEach(p => {
      const card = el("article", "admin-product");
      const head = el("div", "admin-product-head");
      const validPhotos = sanitizeProductImageUrls(p.image_urls, cfg.supabaseUrl, 8);
      if (validPhotos[0]) {
        const img = document.createElement("img");
        img.alt = p.name + " product photo";
        img.src = validPhotos[0];
        img.loading = "lazy";
        head.append(img);
      }
      const info = el("div", "admin-product-info");
      info.append(
        el("h3", "", p.name),
        el(
          "p",
          "admin-meta",
          (p.owner_type === "platform"
            ? "Vosivosi Official Store"
            : p.seller_name || "Seller") +
            " · " +
            (p.category_name || "Uncategorised") +
            " · " +
            p.status
        ),
        el(
          "p",
          "admin-meta",
          money(p.price) +
            " · stock " +
            p.stock_quantity +
            " · " +
            (p.sku || "No SKU")
        ),
        el("p", "admin-meta", p.description || "No description supplied.")
      );
      head.append(info);
      card.append(head);

      const note = document.createElement("textarea");
      note.rows = 2;
      note.maxLength = 1000;
      note.placeholder =
        "Review note (required for rejection, suspension or changes requested)";
      note.setAttribute("aria-label", "Review note for " + p.name);

      const actions = el("div", "admin-actions");
      let decisions = [];
      if (["pending_review", "changes_requested"].includes(p.status)) {
        decisions = [
          ["approved", "Approve"],
          ["changes_requested", "Request changes"],
          ["rejected", "Reject"]
        ];
      } else if (p.status === "active") {
        decisions = [
          ["suspended", "Suspend listing"],
          ["archived", "Archive listing"]
        ];
      } else if (p.status === "suspended") {
        decisions = [
          ["reinstated", "Reinstate listing"],
          ["archived", "Archive listing"]
        ];
      }

      decisions.forEach(([decision, label]) => {
        const b = el(
          "button",
          ["rejected", "changes_requested", "suspended", "archived"].includes(
            decision
          )
            ? "admin-reject"
            : "admin-approve",
          label
        );
        b.type = "button";
        b.addEventListener("click", async () => {
          if (
            ["rejected", "changes_requested", "suspended"].includes(decision) &&
            !note.value.trim()
          ) {
            msg(
              reviewMsg,
              "Add a clear reason before rejecting, suspending or requesting changes.",
              true
            );
            return;
          }
          b.disabled = true;
          const { error: reviewError } = await db.rpc(
            "vosivosi_admin_review_product",
            {
              p_product_id: p.id,
              p_decision: decision,
              p_notes: note.value.trim() || null
            }
          );
          if (reviewError) {
            msg(reviewMsg, reviewError.message, true);
            b.disabled = false;
            return;
          }
          msg(reviewMsg, "Product review saved: " + decision + ".");
          await Promise.all([loadProductReviews(), loadProductAudit()]);
        });
        actions.append(b);
      });
      card.append(note, actions);
      list.append(card);
    });
  }

  async function loadProductAudit() {
    const wrap = $("productReviewAudit");
    wrap.replaceChildren();
    const { data, error } = await db
      .from("product_review_events")
      .select("product_id,event_type,previous_status,new_status,notes,created_at")
      .order("created_at", { ascending: false })
      .limit(30);
    if (error) {
      wrap.append(
        el("p", "admin-muted", "Audit history unavailable: " + error.message)
      );
      return;
    }
    if (!data?.length) {
      wrap.append(
        el(
          "p",
          "admin-muted",
          "Product review decisions and submissions will be recorded here."
        )
      );
      return;
    }
    data.forEach(e => {
      const item = el("article", "admin-seller");
      item.append(
        el("strong", "", e.event_type.replaceAll("_", " ") + " · " + e.new_status),
        el(
          "p",
          "admin-meta",
          "Product " + e.product_id + " · " + new Date(e.created_at).toLocaleString()
        ),
        el("p", "admin-meta", e.notes || "No review note.")
      );
      wrap.append(item);
    });
  }

  async function uploadPlatformImage(file) {
    if (
      !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
      file.size > 5242880
    ) {
      throw new Error("Choose JPG, PNG or WebP photos no larger than 5 MB each.");
    }
    const ext =
      file.type === "image/png"
        ? "png"
        : file.type === "image/webp"
          ? "webp"
          : "jpg";
    const storagePath = "platform/" + crypto.randomUUID() + "." + ext;
    const { error } = await db.storage
      .from("product-images")
      .upload(storagePath, file, { contentType: file.type, upsert: false });
    if (error) throw error;
    return {
      publicUrl: db.storage.from("product-images").getPublicUrl(storagePath).data
        .publicUrl,
      storagePath
    };
  }

  function renderPlatformPhotoManager() {
    const wrap = $("platformExistingPhotosWrap");
    const box = $("platformExistingPhotos");
    if (!wrap || !box) return;
    box.replaceChildren();
    if (!platformDraftImages.length) {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;
    platformDraftImages.forEach((url, index) => {
      const card = el("div", "photo-manager-item");
      const img = el("img");
      img.src = url;
      img.alt = "Platform photo " + (index + 1);
      const actions = el("div", "photo-manager-actions");
      if (index > 0) {
        const firstBtn = el("button", "", "Primary");
        firstBtn.type = "button";
        firstBtn.addEventListener("click", () => {
          const [picked] = platformDraftImages.splice(index, 1);
          platformDraftImages.unshift(picked);
          renderPlatformPhotoManager();
        });
        actions.appendChild(firstBtn);
      }
      const removeBtn = el("button", "", "Remove");
      removeBtn.type = "button";
      removeBtn.addEventListener("click", () => {
        const [removed] = platformDraftImages.splice(index, 1);
        if (removed) platformRemovedImages.push(removed);
        renderPlatformPhotoManager();
      });
      actions.appendChild(removeBtn);
      card.append(img, actions);
      box.appendChild(card);
    });
  }

  function clearPlatformForm() {
    $("platformProductForm").reset();
    $("platformProductId").value = "";
    $("platformImages").value = "";
    $("platformStatus").value = "draft";
    $("platformMovementReason").value = "stock_received";
    platformDraftImages = [];
    platformRemovedImages = [];
    renderPlatformPhotoManager();
  }

  function editPlatformProduct(p) {
    $("platformProductId").value = p.id;
    $("platformName").value = p.name;
    $("platformSku").value = p.sku || "";
    $("platformCategory").value = p.category_id || "";
    $("platformStatus").value = p.status;
    $("platformCost").value = p.cost_price;
    $("platformPrice").value = p.price;
    $("platformStock").value = p.stock_quantity;
    $("platformDescription").value = p.description || "";
    $("platformImages").value = "";
    $("platformMovementReason").value = "stock_received";
    $("platformStockNote").value = "";
    platformDraftImages = sanitizeProductImageUrls(p.image_urls, cfg.supabaseUrl, 8);
    platformRemovedImages = [];
    renderPlatformPhotoManager();
    window.scrollTo({
      top:
        $("platformProductForm").getBoundingClientRect().top + window.scrollY - 20,
      behavior: "smooth"
    });
    msg(
      platformMsg,
      "Editing " + p.name + ". Reorder or remove photos below, or upload new ones."
    );
  }

  async function loadPlatformProducts() {
    const { data, error } = await db.rpc("vosivosi_admin_list_platform_products");
    const list = $("platformProductList");
    list.replaceChildren();
    if (error) {
      msg(platformMsg, error.message, true);
      return;
    }
    platformProducts = data || [];
    if (!platformProducts.length) {
      list.append(
        el(
          "p",
          "admin-muted",
          "No Vosivosi-owned products yet. Add your first product above."
        )
      );
      return;
    }
    platformProducts.forEach(p => {
      const card = el("article", "admin-product");
      const head = el("div", "admin-product-head");
      const validPhotos = sanitizeProductImageUrls(p.image_urls, cfg.supabaseUrl, 8);
      if (validPhotos[0]) {
        const img = document.createElement("img");
        img.alt = p.name;
        img.src = validPhotos[0];
        img.loading = "lazy";
        head.append(img);
      }
      const info = el("div", "admin-product-info");
      const margin = Number(p.price) - Number(p.cost_price);
      info.append(
        el("h3", "", p.name),
        el(
          "p",
          "admin-meta",
          (p.category_name || "Uncategorised") +
            " · " +
            p.status +
            " · stock " +
            p.stock_quantity
        ),
        el(
          "p",
          "admin-meta",
          "Buying cost " +
            money(p.cost_price) +
            " · Selling price " +
            money(p.price) +
            " · Gross margin " +
            money(margin)
        ),
        el("p", "admin-meta", p.sku || "No SKU")
      );
      head.append(info);
      const actions = el("div", "admin-actions");
      const edit = el("button", "admin-approve", "Edit product / stock");
      edit.type = "button";
      edit.addEventListener("click", () => editPlatformProduct(p));
      actions.append(edit);
      card.append(head, actions);
      list.append(card);
    });
  }

  async function loadPlatformMovements() {
    const { data, error } = await db
      .from("platform_inventory_movements")
      .select(
        "product_id,quantity_change,previous_quantity,new_quantity,reason,note,created_at"
      )
      .order("created_at", { ascending: false })
      .limit(50);
    const wrap = $("platformMovementList");
    wrap.replaceChildren();
    if (error) {
      wrap.append(
        el("p", "admin-muted", "Stock history could not be loaded: " + error.message)
      );
      return;
    }
    if (!data?.length) {
      wrap.append(
        el("p", "admin-muted", "Stock receipts and adjustments will appear here.")
      );
      return;
    }
    const table = el("table", "admin-stock-table");
    const thead = el("thead");
    const row = el("tr");
    ["Date", "Product", "Change", "Previous", "New", "Reason", "Note"].forEach(x =>
      row.append(el("th", "", x))
    );
    thead.append(row);
    const tbody = el("tbody");
    data.forEach(m => {
      const p = platformProducts.find(x => x.id === m.product_id);
      const tr = el("tr");
      [
        new Date(m.created_at).toLocaleString(),
        p?.name || m.product_id,
        m.quantity_change > 0 ? "+" + m.quantity_change : String(m.quantity_change),
        String(m.previous_quantity),
        String(m.new_quantity),
        m.reason.replaceAll("_", " "),
        m.note || "—"
      ].forEach(v => tr.append(el("td", "", v)));
      tbody.append(tr);
    });
    table.append(thead, tbody);
    wrap.append(table);
  }

  $("platformProductForm").addEventListener("submit", async e => {
    e.preventDefault();
    const b = $("platformSave");
    b.disabled = true;
    msg(platformMsg, "Saving Vosivosi product…");
    const newlyUploadedPaths = [];

    try {
      const id = $("platformProductId").value;
      const existing = platformProducts.find(p => p.id === id);
      const files = [...$("platformImages").files];
      const images = existing ? [...platformDraftImages] : [];

      if (images.length + files.length > 8) {
        throw new Error("A product can have up to 8 photos.");
      }

      const name = $("platformName").value.trim();
      const priceVal = Number($("platformPrice").value);
      const costVal = Number($("platformCost").value);
      const stockVal = Number($("platformStock").value);
      if (
        !name ||
        !Number.isFinite(priceVal) ||
        priceVal <= 0 ||
        !Number.isFinite(costVal) ||
        costVal < 0 ||
        !Number.isInteger(stockVal) ||
        stockVal < 0
      ) {
        throw new Error(
          "Check the product name, buying cost, selling price and whole-number stock quantity."
        );
      }

      for (const file of files) {
        const uploaded = await uploadPlatformImage(file);
        newlyUploadedPaths.push(uploaded.storagePath);
        images.push(uploaded.publicUrl);
      }

      const args = {
        p_product_id: id || null,
        p_name: name,
        p_slug:
          existing?.slug ||
          slugifyBase(name, 145, "product") + "-" + crypto.randomUUID().slice(0, 6),
        p_description: $("platformDescription").value.trim() || null,
        p_category_id: $("platformCategory").value || null,
        p_price: priceVal,
        p_cost_price: costVal,
        p_stock_quantity: stockVal,
        p_image_urls: images,
        p_sku: $("platformSku").value.trim() || null,
        p_status: $("platformStatus").value,
        p_movement_reason: existing
          ? $("platformMovementReason").value
          : "initial_stock",
        p_note: $("platformStockNote").value.trim() || null
      };

      const { data, error } = await db.rpc(
        "vosivosi_admin_save_platform_product",
        args
      );
      if (error) throw error;

      // Best-effort cleanup of removed platform photos once admin delete policy is applied
      const pathsToRemove = platformRemovedImages
        .map(url => extractProductImageStoragePath(url, cfg.supabaseUrl))
        .filter(p => p && p.startsWith("platform/"));
      if (pathsToRemove.length) {
        await db.storage.from("product-images").remove(pathsToRemove);
      }

      msg(platformMsg, "Vosivosi product saved. Product reference: " + data);
      clearPlatformForm();
      await Promise.all([loadPlatformProducts(), loadPlatformMovements()]);
    } catch (err) {
      if (newlyUploadedPaths.length) {
        await db.storage.from("product-images").remove(newlyUploadedPaths);
      }
      msg(platformMsg, err.message || "The product could not be saved.", true);
    } finally {
      b.disabled = false;
    }
  });

  $("platformClear").addEventListener("click", clearPlatformForm);
  $("platformRefresh").addEventListener("click", async () => {
    await Promise.all([loadPlatformProducts(), loadPlatformMovements()]);
  });
  $("productReviewRefresh").addEventListener("click", loadProductReviews);
  $("productReviewFilter").addEventListener("change", loadProductReviews);

  $("adminForgotBtn").addEventListener("click", () => {
    setAdminAuthMode(authMode === "signin" ? "reset_request" : "signin");
  });

  $("adminAuthForm").addEventListener("submit", async e => {
    e.preventDefault();
    const b = $("adminLoginButton");
    b.disabled = true;

    if (authMode === "reset_request") {
      msg(authMsg, "Requesting recovery link…");
      const { error } = await db.auth.resetPasswordForEmail(
        $("adminEmail").value.trim(),
        { redirectTo: window.location.origin + "/admin.html" }
      );
      b.disabled = false;
      if (error) {
        msg(authMsg, "Recovery request could not be completed.", true);
        return;
      }
      msg(
        authMsg,
        "If an authorised account matches that email, a recovery link has been sent."
      );
      return;
    }

    if (authMode === "reset_update") {
      const nextPassword = $("adminPassword").value;
      if (nextPassword.length < 12) {
        b.disabled = false;
        msg(
          authMsg,
          "Choose an administrator password of at least 12 characters.",
          true
        );
        return;
      }
      msg(authMsg, "Updating administrator password…");
      const { error } = await db.auth.updateUser({ password: nextPassword });
      b.disabled = false;
      if (error) {
        msg(authMsg, error.message || "Password update failed.", true);
        return;
      }
      setAdminAuthMode("signin");
      await load();
      return;
    }

    if (authMode === "mfa") {
      msg(authMsg, "Verifying authenticator code…");
      const code = $("adminMfaCode").value.trim();
      const { error } = await db.auth.mfa.challengeAndVerify({
        factorId: pendingMfaFactorId,
        code
      });
      b.disabled = false;
      if (error) {
        msg(authMsg, "Invalid or expired verification code.", true);
        return;
      }
      await load();
      return;
    }

    msg(authMsg, "Signing in…");
    const { error } = await db.auth.signInWithPassword({
      email: $("adminEmail").value.trim(),
      password: $("adminPassword").value
    });
    b.disabled = false;
    if (error) {
      msg(authMsg, "Incorrect email address or password.", true);
      return;
    }
    await load();
  });

  $("adminRefresh").addEventListener("click", load);
  $("adminPayoutRefresh").addEventListener("click", loadPayouts);
  $("adminOrderRefresh").addEventListener("click", loadOrders);
  $("adminOrderFilter").addEventListener("change", loadOrders);

  $("adminSignOut").addEventListener("click", async () => {
    await db.auth.signOut();
    clearSensitiveDom();
    workspace.hidden = true;
    login.hidden = false;
    setAdminAuthMode("signin");
    msg(authMsg, "You have signed out.");
  });

  db.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") {
      clearSensitiveDom();
      workspace.hidden = true;
      login.hidden = false;
      setAdminAuthMode("reset_update");
      return;
    }
    if (!session?.user) {
      clearSensitiveDom();
      workspace.hidden = true;
      login.hidden = false;
      if (authMode !== "reset_update") setAdminAuthMode("signin");
    }
  });

  db.auth.getSession().then(({ data }) => {
    if (data.session) load();
  });
})();
