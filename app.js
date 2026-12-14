/* VOSIVOSI — Main storefront logic */
import {
  formatZmw,
  sanitizeProductImageUrls,
  sanitizeSavedCart,
  filterCatalogueProducts
} from "./lib/vosivosi-shared.js";

(() => {
  "use strict";

  const cfg = window.VOSI_CONFIG || {};
  const categories = window.VOSI_CATEGORIES || [];
  const products = window.VOSI_PRODUCTS || [];

  const $ = id => document.getElementById(id);
  const K = amount => formatZmw(amount, cfg.currency || "K");

  const CART_KEY = "vosivosi_cart_v1";
  const CATALOGUE_PAGE_SIZE = 48;
  const CHECKOUT_ENABLED = cfg.checkoutEnabled === true;

  let cat = "All";
  let query = "";
  let cart = loadCart();
  let catalogOffset = 0;
  let hasMoreProducts = false;
  let lastCartTrigger = null;

  const INFO_TOPICS = {
    about: {
      kicker: "ABOUT VOSIVOSI",
      title: "Zambia's marketplace for everyday essentials & local sellers",
      paragraphs: [
        "VOSIVOSI connects shoppers across Zambia with verified local sellers and genuine VOSIVOSI-stocked essentials in one trusted storefront.",
        "Every seller application and product listing is reviewed before going live so shoppers see accurate descriptions, clear ZMW pricing, and genuine product photos."
      ]
    },
    delivery: {
      kicker: "DELIVERY INFORMATION",
      title: "How delivery works on VOSIVOSI",
      paragraphs: [
        "Delivery coverage, courier partners, and ZMW delivery rates across Lusaka, the Copperbelt, and provincial towns are currently being finalised ahead of live checkout.",
        "You can already create your VOSIVOSI account and save your Zambia delivery addresses so you are ready as soon as order placement opens."
      ]
    },
    returns: {
      kicker: "RETURNS & BUYER PROTECTION",
      title: "Clear expectations before you pay",
      paragraphs: [
        "No online payments are collected while checkout is in pre-launch mode.",
        "When live transactions launch, eligible damaged, defective, or misdescribed items will be covered by VOSIVOSI's documented returns and dispute resolution process before seller payout release."
      ]
    },
    terms: {
      kicker: "MARKETPLACE TERMS & PRIVACY",
      title: "Responsible data handling & marketplace standards",
      paragraphs: [
        "VOSIVOSI collects only the account, delivery address, and seller verification details needed to operate your marketplace account securely.",
        "Seller contact details remain protected, and every administrative or moderation decision is recorded in an immutable audit log."
      ]
    },
    support: {
      kicker: "CUSTOMER & SELLER SUPPORT",
      title: "Need help with your account or seller application?",
      paragraphs: [
        "For seller onboarding enquiries, product review questions, or account assistance, sign in via Account & Orders to check your live application status.",
        cfg.merchantWhatsApp
          ? "Official support WhatsApp: " + cfg.merchantWhatsApp
          : "Direct customer support channels (email & WhatsApp) will be published here prior to opening live customer checkout."
      ]
    }
  };

  function make(tag, className = "", text = "") {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== "") element.textContent = text;
    return element;
  }

  function loadCart() {
    try {
      const saved = JSON.parse(localStorage.getItem(CART_KEY) || "{}");
      return sanitizeSavedCart(saved, 99);
    } catch {
      return {};
    }
  }

  function saveCart() {
    try {
      localStorage.setItem(CART_KEY, JSON.stringify(cart));
    } catch {
      toast("Your cart could not be saved on this device.");
    }
  }

  function toast(message) {
    const element = $("toast");
    if (!element) return;

    element.textContent = message;
    element.classList.add("show");

    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => element.classList.remove("show"), 2600);
  }

  /* Categories and navigation */

  function buildNav() {
    const nav = $("nav");
    const tiles = $("tiles");
    const select = $("scat");

    if (!nav || !tiles || !select) return;

    nav.replaceChildren();
    tiles.replaceChildren();
    select.replaceChildren(new Option("All", "All"));

    [{ n: "All", i: "🛍️" }, ...categories].forEach(category => {
      const link = make(
        "a",
        category.n === cat ? "on" : "",
        category.n === "All" ? "All Products" : category.n
      );

      link.href = "#deals";
      link.dataset.c = category.n;

      link.addEventListener("click", event => {
        event.preventDefault();
        setCat(category.n);
      });

      nav.appendChild(link);

      if (category.n !== "All") {
        select.appendChild(new Option(category.n, category.n));

        const tile = make("button", "tile");
        tile.type = "button";
        tile.setAttribute("aria-label", "Browse " + category.n);
        tile.append(make("div", "ic", category.i), make("div", "", category.n));

        tile.addEventListener("click", () => setCat(category.n));
        tiles.appendChild(tile);
      }
    });

    select.value = cat;
  }

  function setCat(category) {
    cat = category;
    if ($("scat")) $("scat").value = category;

    document.querySelectorAll("nav.cats a").forEach(link => {
      link.classList.toggle("on", link.dataset.c === category);
    });

    if ($("gtitle")) {
      $("gtitle").textContent = category === "All" ? "Today's deals" : category;
    }

    render();

    $("deals")?.scrollIntoView({
      behavior: "smooth",
      block: "start"
    });
  }

  /* Product details */

  function showProduct(product) {
    let dialog = $("productDialog");
    if (!dialog) {
      dialog = make("dialog", "product-dialog");
      dialog.id = "productDialog";
      dialog.addEventListener("click", event => {
        if (event.target === dialog) dialog.close();
      });
      document.body.appendChild(dialog);
    }
    dialog.replaceChildren();

    const close = make("button", "product-dialog-close", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Close product details");
    close.addEventListener("click", () => dialog.close());

    const title = make("h2", "product-dialog-title", product.t);
    const images = Array.isArray(product.images) ? product.images : [];
    const gallery = make("section", "product-gallery");
    gallery.setAttribute("aria-label", "Product photos");
    let activeImage = 0;

    const stage = make("div", "product-gallery-stage");
    const mainImage = make("img", "product-gallery-main-img");
    mainImage.alt = product.t + " — product photo 1";
    mainImage.decoding = "async";
    const counter = make("span", "product-gallery-counter");
    const previous = make(
      "button",
      "product-gallery-arrow product-gallery-prev",
      "‹"
    );
    const next = make("button", "product-gallery-arrow product-gallery-next", "›");
    previous.type = next.type = "button";
    previous.setAttribute("aria-label", "Previous product photo");
    next.setAttribute("aria-label", "Next product photo");
    const thumbnails = make("div", "product-gallery-thumbnails");
    const thumbButtons = [];

    function selectImage(index) {
      if (!images.length) return;
      activeImage = (index + images.length) % images.length;
      mainImage.src = images[activeImage];
      mainImage.alt = product.t + " — product photo " + (activeImage + 1);
      counter.textContent = activeImage + 1 + " / " + images.length;
      thumbButtons.forEach((button, i) => {
        const selected = i === activeImage;
        button.setAttribute("aria-pressed", selected ? "true" : "false");
        button.classList.toggle("is-selected", selected);
      });
      previous.hidden = next.hidden = counter.hidden = images.length < 2;
    }

    function openImageViewer() {
      if (!images.length) return;
      let viewer = $("imageViewer");
      if (!viewer) {
        viewer = make("dialog", "image-viewer-dialog");
        viewer.id = "imageViewer";
        viewer.addEventListener("click", event => {
          if (event.target === viewer) viewer.close();
        });
        document.body.appendChild(viewer);
      }
      viewer.replaceChildren();
      const viewerClose = make("button", "image-viewer-close", "Close ×");
      viewerClose.type = "button";
      viewerClose.addEventListener("click", () => viewer.close());
      const large = make("img", "image-viewer-large");
      large.src = images[activeImage];
      large.alt = product.t + " — enlarged photo " + (activeImage + 1);
      viewer.append(viewerClose, large);
      if (!viewer.open) viewer.showModal();
    }

    if (images.length) {
      images.forEach((src, index) => {
        const thumb = make("button", "product-gallery-thumb");
        thumb.type = "button";
        thumb.setAttribute("aria-label", "View product photo " + (index + 1));
        const thumbImage = make("img", "product-gallery-thumb-img");
        thumbImage.src = src;
        thumbImage.alt = "";
        thumbImage.loading = "lazy";
        thumb.appendChild(thumbImage);
        thumb.addEventListener("click", () => selectImage(index));
        thumbButtons.push(thumb);
        thumbnails.appendChild(thumb);
      });
      mainImage.addEventListener("click", openImageViewer);
      mainImage.addEventListener(
        "error",
        () => {
          mainImage.alt = "This product photo could not be loaded.";
        },
        { once: true }
      );
      previous.addEventListener("click", () => selectImage(activeImage - 1));
      next.addEventListener("click", () => selectImage(activeImage + 1));
      stage.append(mainImage, previous, next, counter);
      gallery.append(stage, thumbnails);
      selectImage(0);
    } else {
      gallery.appendChild(
        make("div", "product-gallery-empty", "No product photos are available.")
      );
    }

    const vendor = make("p", "vendor", "Seller: " + product.v);
    const price = make("h3", "price", K(product.p));
    const category = make("p", "vendor", "Category: " + product.c);
    const description = make(
      "p",
      "vendor product-dialog-description",
      product.d || "Product details will be provided by the seller."
    );
    const add = make("button", "add", "Add to cart");
    add.type = "button";
    add.addEventListener("click", () => {
      addCart(product.id);
      dialog.close();
    });
    dialog.append(close, title, gallery, vendor, price, category, description, add);
    if (!dialog.open) dialog.showModal();
  }

  /* Product display and search */

  function render() {
    const grid = $("grid");
    if (!grid) return;

    grid.replaceChildren();

    const list = filterCatalogueProducts(products, cat, query);

    const loadMoreWrap = $("loadMoreWrap");
    if (loadMoreWrap) {
      loadMoreWrap.hidden = !hasMoreProducts || cat !== "All" || Boolean(query);
    }

    if (!list.length) {
      grid.appendChild(
        make(
          "div",
          "empty",
          query || cat !== "All"
            ? "No products match your search right now. Try viewing all categories."
            : "No live products are listed here yet. Please check back soon."
        )
      );
      return;
    }

    list.forEach(product => {
      const card = make("article", "card");

      if (product.old) {
        const discount = Math.round((1 - product.p / product.old) * 100);
        card.appendChild(make("div", "badge", discount + "% off"));
      }

      const imageArea = make("button", "img");
      imageArea.type = "button";
      imageArea.setAttribute("aria-label", "View details for " + product.t);

      if (product.img) {
        const image = document.createElement("img");
        image.src = product.img;
        image.alt = product.t;
        image.loading = "lazy";
        imageArea.appendChild(image);
      } else {
        imageArea.textContent = "Product image coming soon";
      }

      imageArea.addEventListener("click", () => showProduct(product));

      const info = make("div", "info");
      const title = make("button", "title", product.t);
      title.type = "button";
      title.addEventListener("click", () => showProduct(product));

      const price = make("div", "price", K(product.p));

      if (product.old) {
        price.appendChild(make("s", "", K(product.old)));
      }

      const add = make("button", "add", "Add to cart");
      add.type = "button";
      add.addEventListener("click", () => addCart(product.id));

      info.append(
        title,
        make("div", "vendor", "Seller: " + product.v),
        price,
        make("div", "ship", "Delivery details confirmed before checkout."),
        add
      );

      card.append(imageArea, info);
      grid.appendChild(card);
    });
  }

  function doSearch() {
    query = ($("q")?.value || "").trim().toLowerCase();
    cat = $("scat")?.value || "All";

    document.querySelectorAll("nav.cats a").forEach(link => {
      link.classList.toggle("on", link.dataset.c === cat);
    });

    if ($("gtitle")) {
      $("gtitle").textContent = cat === "All" ? "Today's deals" : cat;
    }

    render();
  }

  /* Shopping cart */

  function addCart(id) {
    const product = products.find(p => String(p.id) === String(id));
    if (!product) return;
    cart[id] = Math.min((cart[id] || 0) + 1, product.s || 99);
    saveCart();
    drawCart();
    toast("Added to cart");
  }

  function changeQuantity(id, change) {
    const product = products.find(p => String(p.id) === String(id));
    if (!product) return;
    cart[id] = Math.min((cart[id] || 0) + change, product.s || 99);
    if (cart[id] <= 0) delete cart[id];
    saveCart();
    drawCart();
  }

  function drawCart() {
    const box = $("items");
    if (!box) return;

    box.replaceChildren();

    let total = 0;
    let count = 0;

    Object.entries(cart).forEach(([id, quantity]) => {
      const product = products.find(p => String(p.id) === String(id));
      if (!product) return;

      total += product.p * quantity;
      count += quantity;

      const row = make("div", "ci");
      const details = make("div", "t", product.t);
      const qty = make("div", "qty");

      const minus = make("button", "", "−");
      const plus = make("button", "", "+");

      minus.type = "button";
      plus.type = "button";

      minus.setAttribute("aria-label", "Remove one " + product.t);
      plus.setAttribute("aria-label", "Add one " + product.t);

      minus.addEventListener("click", () => changeQuantity(id, -1));
      plus.addEventListener("click", () => changeQuantity(id, 1));

      qty.append(minus, make("span", "", String(quantity)), plus);
      details.appendChild(qty);

      row.append(details, make("b", "", K(product.p * quantity)));
      box.appendChild(row);
    });

    if (count === 0) {
      box.appendChild(make("div", "empty", "Your cart is empty."));
    }

    if ($("count")) $("count").textContent = String(count);
    if ($("total")) $("total").textContent = K(total);

    const checkoutBtn = $("checkout");
    if (checkoutBtn) {
      checkoutBtn.textContent = CHECKOUT_ENABLED
        ? "Continue to checkout"
        : "Checkout opening soon";
    }

    box.appendChild(
      make(
        "p",
        "vendor cart-delivery-note",
        CHECKOUT_ENABLED
          ? "Delivery options will be confirmed before checkout."
          : "Customer checkout is currently disabled while payment and delivery integrations are finalised. Your cart is saved on this device."
      )
    );
  }

  function toggleCart(open) {
    const drawer = $("drawer");
    const overlay = $("ov");
    const cartBtn = $("cartbtn");
    if (!drawer || !overlay) return;

    if (open) {
      lastCartTrigger = document.activeElement;
    }

    drawer.classList.toggle("open", open);
    drawer.setAttribute("aria-hidden", open ? "false" : "true");
    overlay.classList.toggle("is-open", open);
    if (cartBtn) cartBtn.setAttribute("aria-expanded", open ? "true" : "false");

    if (open) {
      $("closecart")?.focus();
    } else if (lastCartTrigger && typeof lastCartTrigger.focus === "function") {
      lastCartTrigger.focus();
      lastCartTrigger = null;
    }
  }

  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && $("drawer")?.classList.contains("open")) {
      toggleCart(false);
    }
  });

  /* Announcement marquee */

  function initVosiMarquee() {
    const track = $("marquee-track");
    if (!track) return;

    const messages = [
      "Discover products from Zambian sellers",
      "Explore more across Zambia",
      "VOSIVOSI — Zambia's everything marketplace"
    ];

    track.replaceChildren();
    messages.forEach(message => {
      track.appendChild(make("span", "", "  •  " + message + "  "));
    });
  }

  /* Info / Policy Dialog */

  function openInfoTopic(topicKey) {
    const topic = INFO_TOPICS[topicKey];
    const dialog = $("infoDialog");
    if (!topic || !dialog) return;

    $("infoDialogKicker").textContent = topic.kicker;
    $("infoDialogTitle").textContent = topic.title;
    const body = $("infoDialogBody");
    body.replaceChildren();
    topic.paragraphs.forEach(text => {
      body.appendChild(make("p", "", text));
    });
    if (!dialog.open) dialog.showModal();
  }

  /* Transactional buyer checkout (safely gated while CHECKOUT_ENABLED is false) */
  let checkoutAddresses = [];
  let checkoutIdempotencyKey = null;

  function checkoutSubtotal() {
    return Object.entries(cart).reduce((sum, [id, quantity]) => {
      const product = products.find(item => String(item.id) === String(id));
      return sum + (product ? product.p * quantity : 0);
    }, 0);
  }

  function updateCheckoutAddressPreview() {
    const selected = checkoutAddresses.find(
      address => address.id === $("checkoutAddress").value
    );
    const preview = $("checkoutAddressPreview");
    if (!selected) {
      preview.textContent = "Choose a saved delivery address.";
      return;
    }
    preview.textContent = [
      selected.recipient_name + " · " + selected.phone,
      selected.address_line1,
      selected.address_line2,
      selected.city,
      selected.province,
      "Zambia"
    ]
      .filter(Boolean)
      .join(", ");
  }

  async function openCheckout() {
    if (!Object.keys(cart).length) {
      toast("Your cart is empty.");
      return;
    }
    if (!CHECKOUT_ENABLED) {
      toast(
        "Checkout is opening soon once payment & delivery setup are finalised. Sign in to save your delivery address in advance."
      );
      return;
    }
    const db = window.VOSI_SUPABASE;
    if (!db) {
      toast("Account services are still loading. Please try again.");
      return;
    }
    const {
      data: { session },
      error: sessionError
    } = await db.auth.getSession();
    if (sessionError || !session?.user) {
      toast("Sign in to continue checkout.");
      const account = $("accountDialog");
      if (account && !account.open) account.showModal();
      return;
    }

    const dialog = $("checkoutDialog");
    $("checkoutSuccess").hidden = true;
    $("checkoutMessage").textContent = "";
    $("checkoutForm").hidden = false;
    $("checkoutNoAddress").hidden = true;
    $("checkoutSubtotal").textContent = K(checkoutSubtotal());
    checkoutIdempotencyKey = sessionStorage.getItem(
      "vosivosi_checkout_idempotency_v1"
    );
    if (!checkoutIdempotencyKey) {
      checkoutIdempotencyKey = crypto.randomUUID();
      sessionStorage.setItem(
        "vosivosi_checkout_idempotency_v1",
        checkoutIdempotencyKey
      );
    }

    const { data, error } = await db
      .from("buyer_addresses")
      .select(
        "id,label,recipient_name,phone,address_line1,address_line2,city,province,is_default"
      )
      .eq("user_id", session.user.id)
      .order("is_default", { ascending: false })
      .order("created_at", { ascending: false });

    if (error) {
      $("checkoutMessage").textContent =
        "Your saved addresses could not be loaded. Please try again.";
      $("checkoutMessage").classList.add("is-error");
      if (!dialog.open) dialog.showModal();
      return;
    }

    checkoutAddresses = data || [];
    const select = $("checkoutAddress");
    select.replaceChildren(new Option("Choose a delivery address", ""));
    checkoutAddresses.forEach(address => {
      const label =
        address.label + " — " + address.address_line1 + ", " + address.city;
      select.add(new Option(label, address.id));
    });

    const defaultAddress =
      checkoutAddresses.find(address => address.is_default) || checkoutAddresses[0];
    if (defaultAddress) {
      select.value = defaultAddress.id;
      updateCheckoutAddressPreview();
      $("checkoutForm").hidden = false;
      $("checkoutNoAddress").hidden = true;
    } else {
      $("checkoutForm").hidden = true;
      $("checkoutNoAddress").hidden = false;
      $("checkoutAddressPreview").textContent = "Add an address to continue.";
    }
    if (!dialog.open) dialog.showModal();
  }

  async function submitCheckout(event) {
    event.preventDefault();
    if (!CHECKOUT_ENABLED) {
      $("checkoutMessage").textContent =
        "Customer checkout is not open yet. Payment and delivery setup must be completed first.";
      $("checkoutMessage").classList.add("is-error");
      return;
    }
    const db = window.VOSI_SUPABASE;
    const submit = $("checkoutSubmit");
    if (!db || !checkoutIdempotencyKey) {
      $("checkoutMessage").textContent =
        "Checkout is not ready. Please close and try again.";
      $("checkoutMessage").classList.add("is-error");
      return;
    }

    const items = Object.entries(cart)
      .filter(
        ([id, quantity]) =>
          products.some(product => String(product.id) === String(id)) && quantity > 0
      )
      .map(([product_id, quantity]) => ({ product_id, quantity }));

    if (!items.length) {
      $("checkoutMessage").textContent =
        "Your cart has no available products. Refresh the catalogue and try again.";
      $("checkoutMessage").classList.add("is-error");
      return;
    }

    submit.disabled = true;
    $("checkoutMessage").classList.remove("is-error");
    $("checkoutMessage").textContent =
      "Checking prices and stock, then creating your order…";
    try {
      const { data, error } = await db.rpc("vosivosi_create_checkout_order", {
        p_items: items,
        p_address_id: $("checkoutAddress").value,
        p_idempotency_key: checkoutIdempotencyKey
      });
      if (error) throw error;
      if (!data?.order_id || !data?.order_number) {
        throw new Error(
          "The order response was incomplete. Please contact support before retrying."
        );
      }

      $("checkoutForm").hidden = true;
      $("checkoutNoAddress").hidden = true;
      $("checkoutSuccess").hidden = false;
      $("checkoutSuccessNumber").textContent = "Order " + data.order_number;
      $("checkoutSuccessDetails").textContent =
        "Products subtotal: " +
        K(data.amount) +
        ". Your order is awaiting payment setup and a delivery quote.";
      $("checkoutMessage").textContent = "";
      cart = {};
      saveCart();
      drawCart();
      sessionStorage.removeItem("vosivosi_checkout_idempotency_v1");
      checkoutIdempotencyKey = null;
      await loadLiveProducts(false);
    } catch (error) {
      console.error("Checkout failed:", error);
      $("checkoutMessage").textContent =
        error.message ||
        "We could not create your order. Your cart has been kept; please try again.";
      $("checkoutMessage").classList.add("is-error");
    } finally {
      submit.disabled = false;
    }
  }

  /* Event listeners */

  $("cartbtn")?.addEventListener("click", () => toggleCart(true));
  $("closecart")?.addEventListener("click", () => toggleCart(false));
  $("ov")?.addEventListener("click", () => toggleCart(false));

  $("sbtn")?.addEventListener("click", doSearch);
  $("q")?.addEventListener("input", doSearch);
  $("scat")?.addEventListener("change", doSearch);

  $("q")?.addEventListener("keydown", event => {
    if (event.key === "Enter") doSearch();
  });

  $("reset")?.addEventListener("click", event => {
    event.preventDefault();
    query = "";
    if ($("q")) $("q").value = "";
    setCat("All");
  });

  $("loadMoreBtn")?.addEventListener("click", () => loadLiveProducts(true));

  document.querySelectorAll("[data-scroll]").forEach(button => {
    button.addEventListener("click", () => {
      const target = $(button.dataset.scroll);
      target?.scrollIntoView({
        behavior: "smooth",
        block: "center"
      });
    });
  });

  document.querySelectorAll("[data-info-topic]").forEach(button => {
    button.addEventListener("click", () => openInfoTopic(button.dataset.infoTopic));
  });

  document.querySelectorAll("[data-footer-cat]").forEach(button => {
    button.addEventListener("click", () => setCat(button.dataset.footerCat));
  });

  document.querySelectorAll("[data-open-orders]").forEach(button => {
    button.addEventListener("click", async () => {
      if (typeof window.VOSI_OPEN_ORDERS === "function") {
        await window.VOSI_OPEN_ORDERS();
      } else {
        $("accountBtn")?.click();
      }
    });
  });

  $("infoDialog")?.addEventListener("click", event => {
    if (event.target === $("infoDialog")) $("infoDialog").close();
  });

  $("checkout")?.addEventListener("click", openCheckout);
  $("checkoutAddress")?.addEventListener("change", updateCheckoutAddressPreview);
  $("checkoutForm")?.addEventListener("submit", submitCheckout);
  $("checkoutClose")?.addEventListener("click", () => $("checkoutDialog")?.close());
  $("checkoutDone")?.addEventListener("click", () => $("checkoutDialog")?.close());
  $("checkoutAddAddress")?.addEventListener("click", async () => {
    $("checkoutDialog")?.close();
    if (window.VOSI_OPEN_ADD_ADDRESS) {
      await window.VOSI_OPEN_ADD_ADDRESS();
    } else {
      const account = $("accountDialog");
      if (account && !account.open) account.showModal();
      toast("Open Delivery addresses and add an address, then return to checkout.");
    }
  });

  async function loadLiveProducts(append = false) {
    if (!cfg.supabaseUrl || !cfg.supabasePublishableKey) {
      $("grid")?.replaceChildren(
        make("div", "empty", "Storefront configuration is missing.")
      );
      return;
    }

    const loadMoreBtn = $("loadMoreBtn");
    if (loadMoreBtn) loadMoreBtn.disabled = true;

    try {
      const nextOffset = append ? catalogOffset : 0;
      const baseUrl = cfg.supabaseUrl.replace(/\/$/, "");
      // Fetch CATALOGUE_PAGE_SIZE + 1 rows and embed approved seller shop name directly via PostgREST FK join
      const endpoint =
        baseUrl +
        `/rest/v1/products?select=id,seller_id,name,description,price,image_urls,stock_quantity,status,owner_type,categories!products_category_id_fkey(name),sellers(business_name)&status=eq.active&stock_quantity=gt.0&order=created_at.desc&limit=${CATALOGUE_PAGE_SIZE + 1}&offset=${nextOffset}`;

      const response = await fetch(endpoint, {
        headers: {
          apikey: cfg.supabasePublishableKey
        }
      });
      if (!response.ok) {
        throw new Error("Catalogue request failed (" + response.status + ")");
      }
      const rows = await response.json();
      hasMoreProducts = rows.length > CATALOGUE_PAGE_SIZE;
      const pageRows = hasMoreProducts ? rows.slice(0, CATALOGUE_PAGE_SIZE) : rows;
      catalogOffset = nextOffset + pageRows.length;

      const mapped = pageRows.map(row => {
        const validImages = sanitizeProductImageUrls(
          row.image_urls,
          cfg.supabaseUrl,
          8
        );
        return {
          id: row.id,
          t: row.name,
          d: row.description || "",
          v:
            row.owner_type === "platform"
              ? "VOSIVOSI Official Store"
              : row.sellers?.business_name || "Verified VOSIVOSI seller",
          p: Number(row.price),
          c: row.categories?.name || "Other",
          img: validImages[0] || "",
          images: validImages,
          s: Number(row.stock_quantity),
          demo: false
        };
      });

      if (append) {
        const existingIds = new Set(products.map(item => String(item.id)));
        mapped.forEach(item => {
          if (!existingIds.has(String(item.id))) products.push(item);
        });
      } else {
        products.splice(0, products.length, ...mapped);
        Object.keys(cart).forEach(id => {
          const item = products.find(p => String(p.id) === String(id));
          if (item) {
            cart[id] = Math.min(cart[id], item.s || 99);
          }
        });
        saveCart();
      }

      render();
      drawCart();
    } catch (error) {
      console.error("Live catalogue could not be loaded:", error);
      if (!append) {
        $("grid")?.replaceChildren(
          make(
            "div",
            "empty",
            "Live products are temporarily unavailable. Please try again shortly."
          )
        );
      } else {
        toast("Could not load additional products. Please try again.");
      }
    } finally {
      if (loadMoreBtn) loadMoreBtn.disabled = false;
    }
  }

  /* Start the storefront */

  buildNav();
  render();
  drawCart();
  initVosiMarquee();
  loadLiveProducts(false);

  /* Hero carousel: automatic, arrows, dots and touch swipe */

  (() => {
    const root = $("heroCarousel");
    if (!root) return;

    const slides = [...root.querySelectorAll(".hero-slide")];
    const dots = [...root.querySelectorAll(".hero-dot")];
    const previous = root.querySelector(".hero-prev");
    const next = root.querySelector(".hero-next");

    let active = 0;
    let timer = null;
    let startX = 0;
    let startY = 0;
    let pointerDown = false;

    const reduced =
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    function show(index) {
      active = (index + slides.length) % slides.length;

      slides.forEach((slide, i) => {
        const selected = i === active;
        slide.classList.toggle("is-active", selected);
        slide.setAttribute("aria-hidden", selected ? "false" : "true");
      });

      dots.forEach((dot, i) => {
        const selected = i === active;
        dot.classList.toggle("is-active", selected);
        dot.setAttribute("aria-pressed", selected ? "true" : "false");
      });
    }

    function stop() {
      if (timer) clearInterval(timer);
      timer = null;
    }

    function start() {
      stop();
      if (!reduced && !document.hidden) {
        timer = setInterval(() => show(active + 1), 6000);
      }
    }

    previous?.addEventListener("click", () => {
      show(active - 1);
      start();
    });

    next?.addEventListener("click", () => {
      show(active + 1);
      start();
    });

    dots.forEach((dot, i) => {
      dot.addEventListener("click", () => {
        show(i);
        start();
      });
    });

    root.addEventListener("mouseenter", stop);
    root.addEventListener("mouseleave", start);
    root.addEventListener("focusin", stop);
    root.addEventListener("focusout", start);

    root.addEventListener("pointerdown", event => {
      pointerDown = true;
      startX = event.clientX;
      startY = event.clientY;
      stop();
    });

    root.addEventListener("pointerup", event => {
      if (!pointerDown) return;
      pointerDown = false;

      const dx = event.clientX - startX;
      const dy = event.clientY - startY;

      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        show(active + (dx < 0 ? 1 : -1));
      }

      start();
    });

    root.addEventListener("pointercancel", () => {
      pointerDown = false;
      start();
    });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) stop();
      else start();
    });

    show(0);
    start();
  })();
})();
