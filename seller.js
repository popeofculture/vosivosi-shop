import { createClient } from "./vendor/supabase.js";
import {
  formatZmw,
  sanitizeProductImageUrls,
  extractProductImageStoragePath,
  slugifyBase,
  getActiveModerationFeedback
} from "./lib/vosivosi-shared.js";

(() => {
  "use strict";

  const cfg = window.VOSI_CONFIG;
  const $ = id => document.getElementById(id);

  function say(id, msg, error = false) {
    const el = $(id);
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle("error", error);
  }

  function node(tag, cls, txt) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (txt !== undefined) el.textContent = txt;
    return el;
  }

  function showGate(title, msg) {
    $("sellerLogin").hidden = true;
    $("sellerWorkspace").hidden = true;
    $("sellerPending").hidden = false;
    $("sellerGateTitle").textContent = title;
    $("sellerGateMessage").textContent = msg;
  }

  if (!cfg?.supabaseUrl || !cfg?.supabasePublishableKey) {
    showGate(
      "Seller Centre unavailable",
      "Marketplace configuration is missing or could not be loaded. Please refresh or try again shortly."
    );
    return;
  }

  const db = createClient(cfg.supabaseUrl, cfg.supabasePublishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });

  let user = null;
  let seller = null;
  let authMode = "signin"; // "signin" | "reset_request" | "reset_update"
  let products = [];
  let orders = [];
  let ledger = [];
  let payouts = [];
  let movements = [];
  let productEvents = [];
  let draftImageUrls = [];
  let removedImageUrls = [];

  const money = n => formatZmw(n, cfg.currency || "K");

  function setSellerAuthMode(nextMode) {
    authMode = nextMode;
    const emailWrap = $("sellerEmailWrap");
    const passwordWrap = $("sellerPasswordWrap");
    const emailInput = $("sellerEmail");
    const passwordInput = $("sellerPassword");
    const forgotBtn = $("sellerForgotBtn");

    if (authMode === "signin") {
      $("sellerAuthHeading").textContent = "Seller sign in";
      $("sellerAuthIntro").textContent =
        "Sign in with the VOSIVOSI account linked to your approved seller application.";
      $("sellerLoginSubmit").textContent = "Sign in";
      emailWrap.hidden = false;
      passwordWrap.hidden = false;
      emailInput.required = true;
      passwordInput.required = true;
      passwordInput.minLength = 8;
      forgotBtn.textContent = "Forgot your password?";
      forgotBtn.hidden = false;
    } else if (authMode === "reset_request") {
      $("sellerAuthHeading").textContent = "Reset seller password";
      $("sellerAuthIntro").textContent =
        "Enter your registered email address to receive a password reset link.";
      $("sellerLoginSubmit").textContent = "Send reset link";
      emailWrap.hidden = false;
      passwordWrap.hidden = true;
      emailInput.required = true;
      passwordInput.required = false;
      forgotBtn.textContent = "Back to sign in";
      forgotBtn.hidden = false;
    } else if (authMode === "reset_update") {
      $("sellerAuthHeading").textContent = "Choose a new password";
      $("sellerAuthIntro").textContent =
        "Enter a new password of at least 10 characters for your seller account.";
      $("sellerLoginSubmit").textContent = "Update password";
      emailWrap.hidden = true;
      passwordWrap.hidden = false;
      emailInput.required = false;
      passwordInput.required = true;
      passwordInput.minLength = 10;
      passwordInput.value = "";
      forgotBtn.hidden = true;
    }
    say("sellerLoginMessage", "");
  }

  function clearSellerDom() {
    products = [];
    orders = [];
    ledger = [];
    payouts = [];
    movements = [];
    productEvents = [];
    draftImageUrls = [];
    removedImageUrls = [];
    [
      "productList",
      "orderList",
      "inventoryList",
      "inventoryHistory",
      "payoutList",
      "ledgerList"
    ].forEach(id => {
      $(id)?.replaceChildren();
    });
  }

  function section(name) {
    document.querySelectorAll(".seller-section").forEach(x => {
      x.hidden = x.id !== "section-" + name;
    });
    document.querySelectorAll(".seller-nav button").forEach(x => {
      x.classList.toggle("active", x.dataset.section === name);
    });
  }

  document.querySelectorAll(".seller-nav button").forEach(b => {
    b.addEventListener("click", () => section(b.dataset.section));
  });

  async function boot() {
    const {
      data: { session }
    } = await db.auth.getSession();
    user = session?.user || null;
    $("sellerSignOut").hidden = !user;

    if (!user) {
      $("sellerLogin").hidden = false;
      $("sellerPending").hidden = true;
      $("sellerWorkspace").hidden = true;
      setSellerAuthMode("signin");
      return;
    }

    const { data: s, error } = await db
      .from("sellers")
      .select(
        "id,business_name,description,contact_email,phone,city,status,seller_type"
      )
      .eq("user_id", user.id)
      .maybeSingle();

    if (error) {
      showGate(
        "Unable to verify seller access",
        "We could not securely verify your seller account. Please refresh or sign in again."
      );
      say("sellerGateStatus", error.message, true);
      return;
    }
    if (!s) {
      showGate(
        "No seller application found",
        "This account does not have a seller application yet. Return to the storefront to apply."
      );
      return;
    }
    seller = s;
    if (s.status !== "approved") {
      showGate(
        "Seller tools unavailable",
        "Your seller account must be approved before you can access product, inventory, order or payout tools."
      );
      $("sellerGateStatus").textContent = "Application status: " + s.status;
      return;
    }

    $("sellerPending").hidden = true;
    $("sellerLogin").hidden = true;
    $("sellerWorkspace").hidden = false;
    $("welcomeTitle").textContent = s.business_name || "Your shop";
    $("profileName").textContent = s.business_name || "—";
    $("profileCity").textContent = s.city || "—";
    $("profileType").textContent = s.seller_type || "—";
    $("profileStatus").textContent = s.status;
    $("profileDescription").textContent =
      s.description || "No shop description supplied.";
    $("profileEditDescription").value = s.description || "";
    $("profileEditEmail").value = s.contact_email || "";
    $("profileEditPhone").value = s.phone || "";
    $("profileEditCity").value = s.city || "";

    await Promise.all([
      loadCategories(),
      loadProducts(),
      loadOrders(),
      loadFinance()
    ]);
  }

  async function loadCategories() {
    const { data, error } = await db
      .from("categories")
      .select("id,name")
      .eq("is_active", true)
      .order("sort_order")
      .order("name");
    if (error) {
      say(
        "productMessage",
        "Categories could not be loaded: " + error.message,
        true
      );
      return;
    }
    const select = $("productCategory");
    select.replaceChildren(new Option("Choose category", ""));
    (data || []).forEach(c => select.add(new Option(c.name, c.id)));
  }

  async function loadProducts() {
    const { data, error } = await db
      .from("products")
      .select(
        "id,name,slug,description,price,stock_quantity,image_urls,status,category_id,created_at"
      )
      .eq("seller_id", seller.id)
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) {
      say("productMessage", "Products could not be loaded: " + error.message, true);
      return;
    }
    products = data || [];
    if (products.length) {
      const eventResult = await db
        .from("product_review_events")
        .select("product_id,event_type,new_status,notes,created_at")
        .in(
          "product_id",
          products.map(p => p.id)
        )
        .order("created_at", { ascending: false })
        .limit(100);
      productEvents = eventResult.data || [];
    } else {
      productEvents = [];
    }
    const movementResult = await db
      .from("seller_inventory_movements")
      .select(
        "product_id,quantity_change,previous_quantity,new_quantity,reason,created_at"
      )
      .eq("seller_id", seller.id)
      .order("created_at", { ascending: false })
      .limit(50);
    movements = movementResult.data || [];
    renderProducts();
    renderInventory();
    $("statProducts").textContent = String(products.length);
    $("statActive").textContent = String(
      products.filter(p => p.status === "active").length
    );
  }

  function renderDraftPhotoManager() {
    const wrap = $("productExistingPhotosWrap");
    const box = $("productExistingPhotos");
    if (!wrap || !box) return;
    box.replaceChildren();
    if (!draftImageUrls.length) {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;
    draftImageUrls.forEach((url, index) => {
      const card = node("div", "photo-manager-item");
      const img = node("img");
      img.src = url;
      img.alt = "Photo " + (index + 1);
      const actions = node("div", "photo-manager-actions");
      if (index > 0) {
        const firstBtn = node("button", "", "Primary");
        firstBtn.type = "button";
        firstBtn.setAttribute(
          "aria-label",
          "Make photo " + (index + 1) + " primary"
        );
        firstBtn.addEventListener("click", () => {
          const [picked] = draftImageUrls.splice(index, 1);
          draftImageUrls.unshift(picked);
          renderDraftPhotoManager();
        });
        actions.appendChild(firstBtn);
      }
      const removeBtn = node("button", "", "Remove");
      removeBtn.type = "button";
      removeBtn.setAttribute("aria-label", "Remove photo " + (index + 1));
      removeBtn.addEventListener("click", () => {
        const [removed] = draftImageUrls.splice(index, 1);
        if (removed) removedImageUrls.push(removed);
        renderDraftPhotoManager();
      });
      actions.appendChild(removeBtn);
      card.append(img, actions);
      box.appendChild(card);
    });
  }

  function resetProductForm() {
    $("productForm").reset();
    $("productId").value = "";
    $("productImage").value = "";
    draftImageUrls = [];
    removedImageUrls = [];
    renderDraftPhotoManager();
  }

  function renderProducts() {
    const list = $("productList");
    list.replaceChildren();
    if (!products.length) {
      list.append(
        node(
          "div",
          "seller-empty",
          "No products yet. Add your first genuine product listing above."
        )
      );
      return;
    }
    products.forEach(p => {
      const item = node("article", "seller-item");
      const validPhotos = sanitizeProductImageUrls(p.image_urls, cfg.supabaseUrl, 8);
      if (validPhotos[0]) {
        const img = node("img");
        img.alt = p.name;
        img.src = validPhotos[0];
        img.loading = "lazy";
        item.appendChild(img);
      }
      const info = node("div", "seller-item-info");
      info.append(
        node("strong", "", p.name),
        node(
          "small",
          "",
          money(p.price) +
            " · Stock " +
            p.stock_quantity +
            " · " +
            p.status.replaceAll("_", " ")
        )
      );
      const feedback = getActiveModerationFeedback(p.status, productEvents, p.id);
      if (feedback) {
        info.append(
          node(
            "small",
            "seller-muted",
            "Administrator feedback: " +
              (feedback.notes || "Please review the listing details.") +
              " · " +
              new Date(feedback.created_at).toLocaleDateString()
          )
        );
      }
      const actions = node("div", "seller-item-actions");
      const edit = node("button", "seller-btn secondary", "Edit");
      edit.type = "button";
      edit.addEventListener("click", () => editProduct(p));
      const archive = node(
        "button",
        "seller-btn danger",
        p.status === "archived" ? "Restore" : "Archive"
      );
      archive.type = "button";
      archive.addEventListener("click", () =>
        setProductStatus(p, p.status === "archived" ? "pending_review" : "archived")
      );
      actions.append(edit, archive);
      item.append(info, actions);
      list.append(item);
    });
  }

  function renderInventory() {
    const wrap = $("inventoryList");
    wrap.replaceChildren();
    if (!products.length) {
      wrap.append(
        node(
          "div",
          "seller-empty",
          "Your inventory will appear here after you add products."
        )
      );
    } else {
      const table = node("table", "seller-table");
      const thead = node("thead");
      const hr = node("tr");
      ["Product", "Current stock", "Listing"].forEach(x =>
        hr.append(node("th", "", x))
      );
      thead.append(hr);
      const tbody = node("tbody");
      products.forEach(p => {
        const tr = node("tr");
        tr.append(
          node("td", "", p.name),
          node("td", "", String(p.stock_quantity)),
          node("td", "", p.status.replaceAll("_", " "))
        );
        tbody.append(tr);
      });
      table.append(thead, tbody);
      wrap.append(table);
    }

    const history = $("inventoryHistory");
    history.replaceChildren();
    if (!movements.length) {
      history.append(
        node(
          "div",
          "seller-empty",
          "Stock adjustments will be recorded here automatically."
        )
      );
      return;
    }
    const ht = node("table", "seller-table");
    const hh = node("thead");
    const historyRow = node("tr");
    ["Date", "Product", "Change", "Previous", "New", "Reason"].forEach(x =>
      historyRow.append(node("th", "", x))
    );
    hh.append(historyRow);
    const hb = node("tbody");
    movements.forEach(m => {
      const p = products.find(x => x.id === m.product_id);
      const tr = node("tr");
      [
        new Date(m.created_at).toLocaleString(),
        p?.name || "Product",
        String(m.quantity_change > 0 ? "+" + m.quantity_change : m.quantity_change),
        String(m.previous_quantity),
        String(m.new_quantity),
        m.reason.replaceAll("_", " ")
      ].forEach(v => tr.append(node("td", "", v)));
      hb.append(tr);
    });
    ht.append(hh, hb);
    history.append(ht);
  }

  function editProduct(p) {
    $("productId").value = p.id;
    $("productName").value = p.name;
    $("productDescription").value = p.description || "";
    $("productPrice").value = p.price;
    $("productStock").value = p.stock_quantity;
    $("productCategory").value = p.category_id || "";
    $("productImage").value = "";
    draftImageUrls = sanitizeProductImageUrls(p.image_urls, cfg.supabaseUrl, 8);
    removedImageUrls = [];
    renderDraftPhotoManager();
    section("products");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function uploadImage(file) {
    if (!file) return null;
    if (
      !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
      file.size > 5242880
    ) {
      throw new Error("Choose a JPG, PNG or WebP image no larger than 5 MB.");
    }
    const ext =
      file.type === "image/png"
        ? "png"
        : file.type === "image/webp"
          ? "webp"
          : "jpg";
    const storagePath = seller.id + "/" + crypto.randomUUID() + "." + ext;
    const { error } = await db.storage
      .from("product-images")
      .upload(storagePath, file, { contentType: file.type, upsert: false });
    if (error) throw error;
    const { data } = db.storage.from("product-images").getPublicUrl(storagePath);
    return { publicUrl: data.publicUrl, storagePath };
  }

  $("productForm").addEventListener("submit", async e => {
    e.preventDefault();
    const btn = $("productSave");
    btn.disabled = true;
    say("productMessage", "Saving product…");
    const newlyUploadedPaths = [];

    try {
      const id = $("productId").value;
      const files = [...$("productImage").files];
      let images = id ? [...draftImageUrls] : [];

      if (images.length + files.length > 8) {
        throw new Error("A product can have up to 8 photos.");
      }

      const productName = $("productName").value.trim();
      const priceValue = Number($("productPrice").value);
      const stockValue = Number($("productStock").value);
      if (
        !productName ||
        !Number.isFinite(priceValue) ||
        priceValue <= 0 ||
        !Number.isInteger(stockValue) ||
        stockValue < 0
      ) {
        throw new Error(
          "Check the product name, positive price and whole-number stock quantity."
        );
      }

      for (const file of files) {
        const uploaded = await uploadImage(file);
        if (uploaded) {
          newlyUploadedPaths.push(uploaded.storagePath);
          images.push(uploaded.publicUrl);
        }
      }

      const existing = products.find(p => p.id === id);
      const payload = {
        seller_id: seller.id,
        name: productName,
        slug:
          existing && existing.name === productName && existing.slug
            ? existing.slug
            : slugifyBase(productName, 150, "product") +
              "-" +
              crypto.randomUUID().slice(0, 6),
        description: $("productDescription").value.trim() || null,
        price: priceValue,
        currency: "ZMW",
        stock_quantity: stockValue,
        category_id: $("productCategory").value || null,
        image_urls: images,
        status: "pending_review"
      };

      const result = id
        ? await db
            .from("products")
            .update(payload)
            .eq("id", id)
            .eq("seller_id", seller.id)
        : await db.from("products").insert(payload);

      if (result.error) throw result.error;

      // Clean up removed storage objects only AFTER the DB update succeeds
      const pathsToRemove = removedImageUrls
        .map(url => extractProductImageStoragePath(url, cfg.supabaseUrl))
        .filter(p => p && p.startsWith(seller.id + "/"));
      if (pathsToRemove.length) {
        await db.storage.from("product-images").remove(pathsToRemove);
      }

      say(
        "productMessage",
        id
          ? "Changes submitted for administrator review."
          : "Product submitted for administrator review."
      );
      resetProductForm();
      await loadProducts();
    } catch (err) {
      // Roll back newly uploaded objects so failed DB writes never leave orphans
      if (newlyUploadedPaths.length) {
        await db.storage.from("product-images").remove(newlyUploadedPaths);
      }
      say("productMessage", err.message || "Product could not be saved.", true);
    } finally {
      btn.disabled = false;
    }
  });

  $("productCancel").addEventListener("click", () => {
    resetProductForm();
    say("productMessage", "");
  });

  async function setProductStatus(p, status) {
    const { error } = await db
      .from("products")
      .update({ status })
      .eq("id", p.id)
      .eq("seller_id", seller.id);
    if (error) {
      say("productMessage", error.message, true);
      return;
    }
    await loadProducts();
  }

  async function loadOrders() {
    const { data, error } = await db
      .from("seller_orders")
      .select(
        "id,order_number,customer_name,customer_phone,delivery_address,delivery_city,subtotal,delivery_fee,total,currency,status,payment_status,created_at,tracking_reference,seller_order_items(product_name,quantity,unit_price,line_total)"
      )
      .eq("seller_id", seller.id)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      $("orderList").replaceChildren(
        node("div", "seller-empty", "Orders could not be loaded: " + error.message)
      );
      return;
    }
    orders = data || [];
    renderOrders();
    $("statOrders").textContent = String(
      orders.filter(
        o =>
          o.payment_status === "paid" &&
          ["confirmed", "processing"].includes(o.status)
      ).length
    );
  }

  function renderOrders() {
    const list = $("orderList");
    list.replaceChildren();
    if (!orders.length) {
      list.append(
        node(
          "div",
          "seller-empty",
          "No customer orders have reached your seller account yet. When checkout is connected to seller order creation, new orders will appear here."
        )
      );
      return;
    }
    orders.forEach(o => {
      const card = node("article", "seller-item");
      const info = node("div", "seller-item-info");
      info.append(
        node("strong", "", "Order " + o.order_number),
        node(
          "small",
          "",
          o.customer_name +
            " · " +
            o.customer_phone +
            " · Products subtotal: " +
            money(o.subtotal ?? o.total)
        ),
        node("small", "", o.status + " · payment " + o.payment_status)
      );
      (o.seller_order_items || []).forEach(i =>
        info.append(node("small", "", i.product_name + " × " + i.quantity))
      );
      if (o.delivery_city || o.delivery_address) {
        info.append(
          node(
            "small",
            "",
            [o.delivery_address, o.delivery_city].filter(Boolean).join(", ")
          )
        );
      }
      const actions = node("div", "seller-item-actions");
      if (o.payment_status !== "paid") {
        info.append(
          node(
            "small",
            "seller-muted",
            "Awaiting payment confirmation; fulfilment is locked."
          )
        );
      } else if (
        o.status === "confirmed" ||
        o.status === "processing" ||
        o.status === "shipped"
      ) {
        const nextStatus =
          o.status === "confirmed"
            ? "processing"
            : o.status === "processing"
              ? "shipped"
              : "delivered";
        const label =
          nextStatus === "processing"
            ? "Start processing"
            : nextStatus === "shipped"
              ? "Mark as dispatched"
              : "Mark as delivered";

        if (nextStatus === "shipped") {
          const trackWrap = node("div", "inline-tracking-form");
          const trackInput = node("input");
          trackInput.type = "text";
          trackInput.maxLength = 120;
          trackInput.placeholder = "Courier / tracking reference";
          trackInput.setAttribute(
            "aria-label",
            "Tracking reference for order " + o.order_number
          );
          const b = node("button", "seller-btn", label);
          b.type = "button";
          b.addEventListener("click", async () => {
            const tracking = trackInput.value.trim();
            if (!tracking) {
              say(
                "orderMessage",
                "Enter a courier or delivery tracking reference before marking dispatched.",
                true
              );
              trackInput.focus();
              return;
            }
            b.disabled = true;
            const { error } = await db.rpc("vosivosi_seller_update_order_status", {
              p_order_id: o.id,
              p_new_status: nextStatus,
              p_tracking_reference: tracking,
              p_note: null
            });
            if (error) {
              say("orderMessage", error.message, true);
              b.disabled = false;
              return;
            }
            say("orderMessage", "Order status updated.");
            await loadOrders();
          });
          trackWrap.append(trackInput, b);
          actions.append(trackWrap);
        } else {
          const b = node("button", "seller-btn", label);
          b.type = "button";
          b.addEventListener("click", async () => {
            b.disabled = true;
            const { error } = await db.rpc("vosivosi_seller_update_order_status", {
              p_order_id: o.id,
              p_new_status: nextStatus,
              p_tracking_reference: null,
              p_note: null
            });
            if (error) {
              say("orderMessage", error.message, true);
              b.disabled = false;
              return;
            }
            say("orderMessage", "Order status updated.");
            await loadOrders();
          });
          actions.append(b);
        }
      }
      card.append(info, actions);
      list.append(card);
    });
  }

  let financeSummary = null;

  async function loadFinance() {
    const [lr, pr, sr] = await Promise.all([
      db
        .from("seller_ledger_entries")
        .select("id,entry_type,amount,currency,description,created_at")
        .eq("seller_id", seller.id)
        .order("created_at", { ascending: false })
        .limit(200),
      db
        .from("seller_payout_requests")
        .select("id,amount,currency,payout_method,status,requested_at,admin_note")
        .eq("seller_id", seller.id)
        .order("requested_at", { ascending: false })
        .limit(200),
      db.rpc("vosivosi_seller_financial_summary")
    ]);
    if (lr.error) {
      say(
        "payoutMessage",
        "Earnings could not be loaded: " + lr.error.message,
        true
      );
      return;
    }
    if (pr.error) {
      say(
        "payoutMessage",
        "Payout history could not be loaded: " + pr.error.message,
        true
      );
      return;
    }
    ledger = lr.data || [];
    payouts = pr.data || [];
    financeSummary = !sr.error && sr.data ? sr.data : null;
    renderFinance();
  }

  function renderFinance() {
    const fallbackTotal = ledger.reduce((a, x) => a + Number(x.amount), 0);
    const fallbackPending = payouts
      .filter(x => x.status === "pending" || x.status === "approved")
      .reduce((a, x) => a + Number(x.amount), 0);
    const fallbackPaid = payouts
      .filter(x => x.status === "paid")
      .reduce((a, x) => a + Number(x.amount), 0);

    const total = financeSummary ? Number(financeSummary.ledger_net) : fallbackTotal;
    const pending = financeSummary
      ? Number(financeSummary.reserved_payouts)
      : fallbackPending;
    const paid = financeSummary ? Number(financeSummary.paid_payouts) : fallbackPaid;
    const available = financeSummary
      ? Number(financeSummary.available_balance)
      : fallbackTotal - fallbackPending - fallbackPaid;

    $("earningTotal").textContent = money(total);
    $("earningAvailable").textContent = money(available);
    $("earningPending").textContent = money(pending);
    $("earningPaid").textContent = money(paid);
    $("statBalance").textContent = money(available);
    $("payoutAmount").max = Math.max(0, available).toFixed(2);
    $("payoutSubmit").disabled = available < 50;

    const pl = $("payoutList");
    pl.replaceChildren();
    if (!payouts.length) {
      pl.append(node("div", "seller-empty", "No payout requests yet."));
    } else {
      payouts.forEach(p => {
        const row = node("div", "seller-item");
        const inf = node("div", "seller-item-info");
        inf.append(
          node(
            "strong",
            "",
            money(p.amount) +
              " · " +
              p.payout_method.replaceAll("_", " ") +
              " · " +
              p.status
          ),
          node(
            "small",
            "",
            new Date(p.requested_at).toLocaleString() +
              (p.admin_note ? " · Note: " + p.admin_note : "")
          )
        );
        row.appendChild(inf);
        pl.appendChild(row);
      });
    }

    const ll = $("ledgerList");
    ll.replaceChildren();
    if (!ledger.length) {
      ll.append(
        node(
          "div",
          "seller-empty",
          "No verified earnings have been recorded yet. Sales credits will appear after successful payment confirmation."
        )
      );
    } else {
      ledger.forEach(x => {
        const d = node("div", "seller-item");
        const inf = node("div", "seller-item-info");
        inf.append(
          node(
            "strong",
            "",
            (Number(x.amount) >= 0 ? "+" : "") +
              money(x.amount) +
              " · " +
              x.entry_type.replaceAll("_", " ")
          ),
          node("small", "", x.description || new Date(x.created_at).toLocaleString())
        );
        d.append(inf);
        ll.append(d);
      });
    }
  }

  $("profileForm").addEventListener("submit", async e => {
    e.preventDefault();
    const email = $("profileEditEmail").value.trim();
    const phone = $("profileEditPhone").value.trim();
    const city = $("profileEditCity").value.trim();
    if (!email || phone.length < 5 || city.length < 2) {
      say(
        "profileMessage",
        "Contact email, phone number and city/town are required.",
        true
      );
      return;
    }

    const b = $("profileSave");
    b.disabled = true;
    say("profileMessage", "Saving shop details…");
    const patch = {
      description: $("profileEditDescription").value.trim() || null,
      contact_email: email,
      phone,
      city
    };
    const { error } = await db
      .from("sellers")
      .update(patch)
      .eq("id", seller.id)
      .eq("user_id", user.id);
    b.disabled = false;
    if (error) {
      say("profileMessage", error.message, true);
      return;
    }
    Object.assign(seller, patch);
    $("profileCity").textContent = patch.city || "—";
    $("profileDescription").textContent =
      patch.description || "No shop description supplied.";
    say("profileMessage", "Shop details updated.");
  });

  $("payoutForm").addEventListener("submit", async e => {
    e.preventDefault();
    const b = $("payoutSubmit");
    b.disabled = true;
    say("payoutMessage", "Submitting payout request…");
    const { data, error } = await db.rpc("vosivosi_seller_request_payout", {
      p_amount: Number($("payoutAmount").value),
      p_payout_method: $("payoutMethod").value,
      p_account_name: $("payoutAccountName").value.trim(),
      p_account_identifier: $("payoutAccountIdentifier").value.trim(),
      p_note: $("payoutNote").value.trim() || null
    });
    b.disabled = false;
    if (error) {
      say("payoutMessage", error.message, true);
      return;
    }
    say("payoutMessage", "Payout request submitted. Reference: " + data);
    $("payoutForm").reset();
    await loadFinance();
  });

  $("sellerForgotBtn").addEventListener("click", () => {
    setSellerAuthMode(authMode === "signin" ? "reset_request" : "signin");
  });

  $("sellerLoginForm").addEventListener("submit", async e => {
    e.preventDefault();
    const b = $("sellerLoginSubmit");
    b.disabled = true;

    if (authMode === "reset_request") {
      say("sellerLoginMessage", "Requesting password reset link…");
      const { error } = await db.auth.resetPasswordForEmail(
        $("sellerEmail").value.trim(),
        { redirectTo: window.location.origin + "/seller.html" }
      );
      b.disabled = false;
      if (error) {
        say(
          "sellerLoginMessage",
          "Could not send password reset request. Please try again.",
          true
        );
        return;
      }
      say(
        "sellerLoginMessage",
        "If an account exists for that email address, a password reset link has been sent."
      );
      return;
    }

    if (authMode === "reset_update") {
      const nextPassword = $("sellerPassword").value;
      if (nextPassword.length < 10) {
        b.disabled = false;
        say(
          "sellerLoginMessage",
          "Choose a password of at least 10 characters.",
          true
        );
        return;
      }
      say("sellerLoginMessage", "Updating password…");
      const { error } = await db.auth.updateUser({ password: nextPassword });
      b.disabled = false;
      if (error) {
        say(
          "sellerLoginMessage",
          error.message || "Password could not be updated.",
          true
        );
        return;
      }
      setSellerAuthMode("signin");
      await boot();
      return;
    }

    say("sellerLoginMessage", "Signing in…");
    const { error } = await db.auth.signInWithPassword({
      email: $("sellerEmail").value.trim(),
      password: $("sellerPassword").value
    });
    b.disabled = false;
    if (error) {
      say("sellerLoginMessage", "Incorrect email address or password.", true);
      return;
    }
    await boot();
  });

  $("sellerSignOut").addEventListener("click", async () => {
    await db.auth.signOut();
    user = null;
    seller = null;
    clearSellerDom();
    $("sellerSignOut").hidden = true;
    $("sellerWorkspace").hidden = true;
    $("sellerPending").hidden = true;
    $("sellerLogin").hidden = false;
    setSellerAuthMode("signin");
    say("sellerLoginMessage", "You have signed out.");
  });

  db.auth.onAuthStateChange((event, session) => {
    user = session?.user || null;
    $("sellerSignOut").hidden = !user;
    if (event === "PASSWORD_RECOVERY") {
      $("sellerWorkspace").hidden = true;
      $("sellerPending").hidden = true;
      $("sellerLogin").hidden = false;
      setSellerAuthMode("reset_update");
    } else if (!user) {
      seller = null;
      clearSellerDom();
      $("sellerWorkspace").hidden = true;
      $("sellerPending").hidden = true;
      $("sellerLogin").hidden = false;
    }
  });

  boot();
})();
