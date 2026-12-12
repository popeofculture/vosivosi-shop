
/* VOSIVOSI — Main storefront logic */

(() => {
  "use strict";

  const categories = VOSI_CATEGORIES;
  const products = VOSI_PRODUCTS;

  const $ = id => document.getElementById(id);
  const K = amount =>
    VOSI_CONFIG.currency + Number(amount || 0).toLocaleString("en-US");

  const CART_KEY = "vosivosi_cart_v1";

  let cat = "All";
  let query = "";
  let cart = loadCart();

  function make(tag, className = "", text = "") {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== "") element.textContent = text;
    return element;
  }

  function loadCart() {
    try {
      const saved = JSON.parse(localStorage.getItem(CART_KEY) || "{}");
      const clean = {};
      Object.entries(saved).forEach(([id, quantity]) => {
        const qty = Number(quantity);
        if (Number.isInteger(qty) && qty > 0) clean[id] = Math.min(qty, 99);
      });
      return clean;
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
    toast.timer = setTimeout(
      () => element.classList.remove("show"),
      2200
    );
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

      link.href = "#";
      link.dataset.c = category.n;

      link.addEventListener("click", event => {
        event.preventDefault();
        setCat(category.n);
      });

      nav.appendChild(link);

      if (category.n !== "All") {
        select.appendChild(new Option(category.n, category.n));

        const tile = make("div", "tile");
        tile.append(
          make("div", "ic", category.i),
          make("div", "", category.n)
        );

        tile.addEventListener("click", () => setCat(category.n));
        tiles.appendChild(tile);
      }
    });

    select.value = cat;
  }

  function setCat(category) {
    cat = category;
    $("scat").value = category;

    document.querySelectorAll("nav.cats a").forEach(link => {
      link.classList.toggle("on", link.dataset.c === category);
    });

    $("gtitle").textContent =
      category === "All" ? "Today's deals" : category;

    render();

    $("deals").scrollIntoView({
      behavior: "smooth",
      block: "start"
    });
  }

  /* Product details */


  function showProduct(product) {
    let dialog = $("productDialog");
    if (!dialog) {
      dialog = make("dialog");
      dialog.id = "productDialog";
      Object.assign(dialog.style, {
        width: "min(680px, 94vw)", maxHeight: "90vh", margin: "auto",
        padding: "clamp(14px, 3vw, 24px)", border: "1px solid #DFE7E1",
        borderRadius: "16px", color: "#17251F", overflowY: "auto"
      });
      dialog.addEventListener("click", event => {
        if (event.target === dialog) dialog.close();
      });
      document.body.appendChild(dialog);
    }
    dialog.replaceChildren();

    const close = make("button", "", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Close product details");
    Object.assign(close.style, {float:"right",border:"0",background:"transparent",fontSize:"28px",cursor:"pointer"});
    close.addEventListener("click", () => dialog.close());

    const title = make("h2", "", product.t);
    title.style.margin = "12px 42px 14px 0";
    const images = Array.isArray(product.images) && product.images.length ? product.images : (product.img ? [product.img] : []);
    const gallery = make("section", "product-gallery");
    gallery.setAttribute("aria-label", "Product photos");
    let activeImage = 0;

    const stage = make("div", "product-gallery-stage");
    const mainImage = document.createElement("img");
    mainImage.alt = product.t + " — product photo 1";
    mainImage.decoding = "async";
    Object.assign(mainImage.style, {
      display:"block",width:"100%",height:"min(48vh, 390px)",objectFit:"contain",
      background:"#F7F9F7",borderRadius:"12px",cursor:"zoom-in"
    });
    const counter = make("span", "product-gallery-counter");
    const previous = make("button", "product-gallery-arrow product-gallery-prev", "‹");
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
      counter.textContent = (activeImage + 1) + " / " + images.length;
      thumbButtons.forEach((button, i) => {
        const selected = i === activeImage;
        button.setAttribute("aria-pressed", selected ? "true" : "false");
        button.style.borderColor = selected ? "#183D32" : "#D7E1DA";
        button.style.boxShadow = selected ? "0 0 0 2px #183D32" : "none";
      });
      previous.hidden = next.hidden = counter.hidden = images.length < 2;
    }

    function openImageViewer() {
      if (!images.length) return;
      let viewer = $("imageViewer");
      if (!viewer) {
        viewer = make("dialog");
        viewer.id = "imageViewer";
        Object.assign(viewer.style, {
          width:"min(96vw, 1100px)",maxWidth:"96vw",maxHeight:"96vh",
          margin:"auto",padding:"12px",border:"0",borderRadius:"14px",
          background:"#101713",color:"#fff"
        });
        viewer.addEventListener("click", event => {
          if (event.target === viewer) viewer.close();
        });
        document.body.appendChild(viewer);
      }
      viewer.replaceChildren();
      const viewerClose = make("button", "", "Close ×");
      viewerClose.type = "button";
      Object.assign(viewerClose.style, {
        display:"block",margin:"0 0 10px auto",padding:"9px 13px",
        border:"1px solid #68756D",borderRadius:"8px",background:"#26352D",
        color:"#fff",fontWeight:"700"
      });
      viewerClose.addEventListener("click", () => viewer.close());
      const large = document.createElement("img");
      large.src = images[activeImage];
      large.alt = product.t + " — enlarged photo " + (activeImage + 1);
      Object.assign(large.style, {
        display:"block",width:"100%",maxHeight:"82vh",objectFit:"contain",borderRadius:"8px"
      });
      viewer.append(viewerClose, large);
      if (!viewer.open) viewer.showModal();
    }

    if (images.length) {
      images.forEach((src, index) => {
        const thumb = make("button", "product-gallery-thumb");
        thumb.type = "button";
        thumb.setAttribute("aria-label", "View product photo " + (index + 1));
        const thumbImage = document.createElement("img");
        thumbImage.src = src;
        thumbImage.alt = "";
        thumbImage.loading = "lazy";
        Object.assign(thumbImage.style, {width:"100%",height:"100%",objectFit:"cover",borderRadius:"7px"});
        thumb.appendChild(thumbImage);
        thumb.addEventListener("click", () => selectImage(index));
        thumbButtons.push(thumb);
        thumbnails.appendChild(thumb);
      });
      mainImage.addEventListener("click", openImageViewer);
      mainImage.addEventListener("error", () => { mainImage.alt = "This product photo could not be loaded."; }, {once:true});
      previous.addEventListener("click", () => selectImage(activeImage - 1));
      next.addEventListener("click", () => selectImage(activeImage + 1));
      stage.append(mainImage, previous, next, counter);
      gallery.append(stage, thumbnails);
      selectImage(0);
    } else {
      gallery.appendChild(make("div", "product-gallery-empty", "No product photos are available."));
    }

    const vendor = make("p", "vendor", "Seller: " + product.v);
    const price = make("h3", "price", K(product.p));
    const category = make("p", "vendor", "Category: " + product.c);
    const description = make("p", "vendor", product.d || "Product details will be provided by the seller.");
    description.style.margin = "14px 0";
    description.style.lineHeight = "1.55";
    const add = make("button", "add", "Add to cart");
    add.type = "button";
    add.style.width = "100%";
    add.addEventListener("click", () => { addCart(product.id); dialog.close(); });
    dialog.append(close, title, gallery, vendor, price, category, description, add);
    if (!dialog.open) dialog.showModal();
  }

  /* Product display and search */

  function render() {
    const grid = $("grid");
    if (!grid) return;

    grid.replaceChildren();

    const list = products.filter(product => {
      const matchesCategory =
        cat === "All" || product.c === cat;

      const searchable =
        (product.t + " " + product.v + " " + product.c).toLowerCase();

      return matchesCategory && searchable.includes(query);
    });

    if (!list.length) {
      grid.appendChild(make("div", "empty", "No live products are listed here yet. Please check back soon."));
      return;
    }

    list.forEach(product => {
      const card = make("div", "card");

      if (product.old) {
        const discount = Math.round(
          (1 - product.p / product.old) * 100
        );
        card.appendChild(make("div", "badge", discount + "% off"));
      }

      const imageArea = make("div", "img");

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
      const title = make("div", "title", product.t);
      title.addEventListener("click", () => showProduct(product));
      title.style.cursor = "pointer";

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
        make("div", "vendor", product.demo
          ? "Demonstration listing"
          : ""),
        price,
        make("div", "ship", "Delivery details confirmed before checkout."),
        add
      );

      card.append(imageArea, info);
      grid.appendChild(card);
    });
  }

  function doSearch() {
    query = $("q").value.trim().toLowerCase();
    cat = $("scat").value || "All";

    document.querySelectorAll("nav.cats a").forEach(link => {
      link.classList.toggle("on", link.dataset.c === cat);
    });

    $("gtitle").textContent =
      cat === "All" ? "Today's deals" : cat;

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

      qty.append(minus, make("span", "", quantity), plus);
      details.appendChild(qty);

      row.append(details, make("b", "", K(product.p * quantity)));
      box.appendChild(row);
    });

    if (count === 0) {
      box.appendChild(make("div", "empty", "Your cart is empty."));
    }

    $("count").textContent = count;
    $("total").textContent = K(total);

    box.appendChild(make("p", "vendor", "Delivery options will be confirmed before checkout."));
  }

  function toggleCart(open) {
    $("drawer").classList.toggle("open", open);
    $("ov").style.display = open ? "block" : "none";
  }

  /* Announcement marquee */

  function initVosiMarquee() {
    const track = $("marquee-track");
    const oldWrap = document.querySelector(".topstrip .wrap");

    const messages = [
      "Discover products from Zambian sellers",
      "Explore more across Zambia",
      "VOSIVOSI — Zambia's everything marketplace"
    ];

    if (track) {
      track.replaceChildren();

      messages.forEach(message => {
        track.appendChild(make("span", "", "  •  " + message + "  "));
      });

      return;
    }

    if (oldWrap && !oldWrap.dataset.marqueeReady) {
      oldWrap.dataset.marqueeReady = "true";

      const movingTrack = make("div", "marquee-track");

      messages.forEach(message => {
        movingTrack.appendChild(
          make("span", "", "  •  " + message + "  ")
        );
      });

      oldWrap.replaceChildren(movingTrack);
    }
  }

  /* Transactional buyer checkout */
  let checkoutAddresses = [];
  let checkoutIdempotencyKey = null;

  function checkoutSubtotal() {
    return Object.entries(cart).reduce((sum, [id, quantity]) => {
      const product = products.find(item => String(item.id) === String(id));
      return sum + (product ? product.p * quantity : 0);
    }, 0);
  }

  function updateCheckoutAddressPreview() {
    const selected = checkoutAddresses.find(address => address.id === $("checkoutAddress").value);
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
    ].filter(Boolean).join(", ");
  }

  async function openCheckout() {
    if (!Object.keys(cart).length) {
      toast("Your cart is empty.");
      return;
    }
    const db = window.VOSI_SUPABASE;
    if (!db) {
      toast("Account services are still loading. Please try again.");
      return;
    }
    const { data: { session }, error: sessionError } = await db.auth.getSession();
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
    $("checkoutSubtotal").textContent = K(checkoutSubtotal().toFixed(2));
    checkoutIdempotencyKey = sessionStorage.getItem("vosivosi_checkout_idempotency_v1");
    if (!checkoutIdempotencyKey) {
      checkoutIdempotencyKey = crypto.randomUUID();
      sessionStorage.setItem("vosivosi_checkout_idempotency_v1", checkoutIdempotencyKey);
    }

    const { data, error } = await db.from("buyer_addresses")
      .select("id,label,recipient_name,phone,address_line1,address_line2,city,province,is_default")
      .eq("user_id", session.user.id)
      .order("is_default", { ascending: false })
      .order("created_at", { ascending: false });

    if (error) {
      $("checkoutMessage").textContent = "Your saved addresses could not be loaded. Please try again.";
      $("checkoutMessage").classList.add("is-error");
      if (!dialog.open) dialog.showModal();
      return;
    }

    checkoutAddresses = data || [];
    const select = $("checkoutAddress");
    select.replaceChildren(new Option("Choose a delivery address", ""));
    checkoutAddresses.forEach(address => {
      const label = address.label + " — " + address.address_line1 + ", " + address.city;
      select.add(new Option(label, address.id));
    });

    const defaultAddress = checkoutAddresses.find(address => address.is_default) || checkoutAddresses[0];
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
    const db = window.VOSI_SUPABASE;
    const submit = $("checkoutSubmit");
    if (!db || !checkoutIdempotencyKey) {
      $("checkoutMessage").textContent = "Checkout is not ready. Please close and try again.";
      $("checkoutMessage").classList.add("is-error");
      return;
    }

    const items = Object.entries(cart)
      .filter(([id, quantity]) => products.some(product => String(product.id) === String(id)) && quantity > 0)
      .map(([product_id, quantity]) => ({ product_id, quantity }));

    if (!items.length) {
      $("checkoutMessage").textContent = "Your cart has no available products. Refresh the catalogue and try again.";
      $("checkoutMessage").classList.add("is-error");
      return;
    }

    submit.disabled = true;
    $("checkoutMessage").classList.remove("is-error");
    $("checkoutMessage").textContent = "Checking prices and stock, then creating your order…";
    try {
      const { data, error } = await db.rpc("vosivosi_create_checkout_order", {
        p_items: items,
        p_address_id: $("checkoutAddress").value,
        p_idempotency_key: checkoutIdempotencyKey
      });
      if (error) throw error;
      if (!data?.order_id || !data?.order_number) {
        throw new Error("The order response was incomplete. Please contact support before retrying.");
      }

      $("checkoutForm").hidden = true;
      $("checkoutNoAddress").hidden = true;
      $("checkoutSuccess").hidden = false;
      $("checkoutSuccessNumber").textContent = "Order " + data.order_number;
      $("checkoutSuccessDetails").textContent =
        "Products subtotal: " + K(data.amount) + ". Your order is awaiting payment setup and a delivery quote.";
      $("checkoutMessage").textContent = "";
      cart = {};
      saveCart();
      drawCart();
      sessionStorage.removeItem("vosivosi_checkout_idempotency_v1");
      checkoutIdempotencyKey = null;
      await loadLiveProducts();
    } catch (error) {
      console.error("Checkout failed:", error);
      $("checkoutMessage").textContent = error.message ||
        "We could not create your order. Your cart has been kept; please try again.";
      $("checkoutMessage").classList.add("is-error");
    } finally {
      submit.disabled = false;
    }
  }

  /* Event listeners */

  $("cartbtn").addEventListener("click", () => toggleCart(true));
  $("closecart").addEventListener("click", () => toggleCart(false));
  $("ov").addEventListener("click", () => toggleCart(false));

  $("sbtn").addEventListener("click", doSearch);

  $("q").addEventListener("input", doSearch);
  $("scat").addEventListener("change", doSearch);

  $("q").addEventListener("keydown", event => {
    if (event.key === "Enter") doSearch();
  });

  $("reset").addEventListener("click", event => {
    event.preventDefault();
    query = "";
    $("q").value = "";
    setCat("All");
  });

  document.querySelectorAll("[data-scroll]").forEach(button => {
    button.addEventListener("click", () => {
      const target = $(button.dataset.scroll);
      if (target) {
        target.scrollIntoView({
          behavior: "smooth",
          block: "center"
        });
      }
    });
  });

  $("checkout").addEventListener("click", openCheckout);
  $("checkoutAddress").addEventListener("change", updateCheckoutAddressPreview);
  $("checkoutForm").addEventListener("submit", submitCheckout);
  $("checkoutClose").addEventListener("click", () => $("checkoutDialog").close());
  $("checkoutDone").addEventListener("click", () => $("checkoutDialog").close());
  $("checkoutAddAddress").addEventListener("click", async () => {
    $("checkoutDialog").close();
    if (window.VOSI_OPEN_ADD_ADDRESS) {
      await window.VOSI_OPEN_ADD_ADDRESS();
    } else {
      const account = $("accountDialog");
      if (account && !account.open) account.showModal();
      toast("Open Delivery addresses and add an address, then return to checkout.");
    }
  });


  async function loadLiveProducts() {
    try {
      const endpoint = VOSI_CONFIG.supabaseUrl.replace(/\/$/, "") +
        "/rest/v1/products?select=id,seller_id,name,description,price,image_urls,stock_quantity,status,owner_type,categories!products_category_id_fkey(name)&status=eq.active&stock_quantity=gt.0&order=created_at.desc";
      const response = await fetch(endpoint, {
        headers: {
          apikey: VOSI_CONFIG.supabasePublishableKey
        }
      });
      if (!response.ok) throw new Error("Catalogue request failed (" + response.status + ")");
      const rows = await response.json();
      const sellerDirectoryResponse = await fetch(
        VOSI_CONFIG.supabaseUrl.replace(/\/$/, "") +
          "/rest/v1/sellers?select=id,business_name,slug",
        {
          headers: {
            apikey: VOSI_CONFIG.supabasePublishableKey
          }
        }
      );
      let sellerDirectory = [];
      if (sellerDirectoryResponse.ok) {
        sellerDirectory = await sellerDirectoryResponse.json();
      } else {
        console.warn("Public seller names are temporarily unavailable:", sellerDirectoryResponse.status);
      }
      const sellerNames = new Map(
        sellerDirectory.map(seller => [seller.id, seller.business_name])
      );
      const live = rows.map(row => ({
        id: row.id,
        t: row.name,
        d: row.description || "",
        v: row.owner_type === "platform"
          ? "VOSIVOSI Official Store"
          : sellerNames.get(row.seller_id) || "Verified VOSIVOSI seller",
        p: Number(row.price),
        c: row.categories?.name || "Other",
        img: row.image_urls?.[0] || "",
        images: (Array.isArray(row.image_urls) ? row.image_urls : []).filter(value => {
          try {
            const imageUrl = new URL(value);
            const storageUrl = new URL(VOSI_CONFIG.supabaseUrl);
            return imageUrl.protocol === "https:" && imageUrl.origin === storageUrl.origin &&
              imageUrl.pathname.startsWith("/storage/v1/object/public/product-images/");
          } catch { return false; }
        }).slice(0, 8),
        s: Number(row.stock_quantity),
        demo: false
      }));
      products.splice(0, products.length, ...live);
      Object.keys(cart).forEach(id => {
        const item = products.find(p => String(p.id) === String(id));
        if (!item) delete cart[id];
        else cart[id] = Math.min(cart[id], item.s || 99);
      });
      saveCart();
      render();
      drawCart();
    } catch (error) {
      console.error("Live catalogue could not be loaded:", error);
      $("grid").replaceChildren(make("div","empty","Live products are temporarily unavailable. Please try again shortly."));
    }
  }

  /* Start the storefront */

  buildNav();
  render();
  drawCart();
  initVosiMarquee();
  loadLiveProducts();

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

    const reduced = window.matchMedia &&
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

    previous.addEventListener("click", () => {
      show(active - 1);
      start();
    });

    next.addEventListener("click", () => {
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
