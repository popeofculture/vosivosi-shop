
/* VOSIVOSI — Main storefront logic */

(() => {
  "use strict";

  const categories = VOSI_CATEGORIES;
  const products = VOSI_PRODUCTS;

  const $ = id => document.getElementById(id);
  const K = amount =>
    VOSI_CONFIG.currency + Number(amount || 0).toLocaleString("en-US");

  const CART_KEY = "vosivosi_cart_v1";
  const FREE_DELIVERY_THRESHOLD = VOSI_CONFIG.freeDeliveryThreshold;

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
        width: "min(440px, 92vw)",
        maxHeight: "85vh",
        margin: "auto",
        padding: "22px",
        border: "1px solid #DFE7E1",
        borderRadius: "14px",
        color: "#17251F"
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
    Object.assign(close.style, {
      float: "right",
      border: "0",
      background: "transparent",
      fontSize: "26px",
      cursor: "pointer"
    });
    close.addEventListener("click", () => dialog.close());

    const title = make("h2", "", product.t);
    title.style.margin = "14px 0";

    const vendor = make("p", "vendor", "Seller: " + product.v);
    const price = make("h3", "price", K(product.p));
    const category = make("p", "vendor", "Category: " + product.c);
    const note = make(
      "p",
      "vendor",
      "Demonstration listing — availability and seller details must be confirmed."
    );
    note.style.margin = "14px 0";
    note.style.lineHeight = "1.5";

    const add = make("button", "add", "Add to cart");
    add.type = "button";
    add.style.width = "100%";
    add.addEventListener("click", () => {
      addCart(product.id);
      dialog.close();
    });

    dialog.append(close, title, vendor, price, category, description, add);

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

      const deliveryMessage =
        "Free delivery in Lusaka on orders over " +
        K(FREE_DELIVERY_THRESHOLD);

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
        make("div", "ship", deliveryMessage),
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

    const delivery = make(
      "p",
      "vendor",
      total > FREE_DELIVERY_THRESHOLD
        ? "Your order qualifies for free delivery in Lusaka."
        : "Free Lusaka delivery applies to orders over " +
          K(FREE_DELIVERY_THRESHOLD) + "."
    );

    delivery.style.marginTop = "8px";
    box.appendChild(delivery);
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
      "Free delivery in Lusaka on orders over K500",
      "Discover products from Zambian sellers",
      "VOSIVOSI — Zambia's everything marketplace"
    ];

    if (track) {
      track.replaceChildren();

      [0, 1].forEach(() => {
        messages.forEach(message => {
          const item = make("span", "", "  •  " + message + "  ");
          item.setAttribute("aria-hidden", "true");
          track.appendChild(item);
        });
      });

      return;
    }

    if (oldWrap && !oldWrap.dataset.marqueeReady) {
      oldWrap.dataset.marqueeReady = "true";

      const movingTrack = make("div", "marquee-track");

      [0, 1].forEach(() => {
        messages.forEach(message => {
          movingTrack.appendChild(
            make("span", "", "  •  " + message + "  ")
          );
        });
      });

      oldWrap.replaceChildren(movingTrack);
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

  $("checkout").addEventListener("click", () => {
    if (!Object.keys(cart).length) {
      toast("Your cart is empty.");
      return;
    }

    toast("Checkout is not connected yet. Your cart is saved.");
  });


  async function loadLiveProducts() {
    try {
      const endpoint = VOSI_CONFIG.supabaseUrl.replace(/\/$/, "") +
        "/rest/v1/products?select=id,name,description,price,image_urls,stock_quantity,status,owner_type,sellers!products_seller_id_fkey(business_name),categories!products_category_id_fkey(name)&status=eq.active&stock_quantity=gt.0&order=created_at.desc";
      const response = await fetch(endpoint, {
        headers: {
          apikey: VOSI_CONFIG.supabasePublishableKey,
          Authorization: "Bearer " + VOSI_CONFIG.supabasePublishableKey
        }
      });
      if (!response.ok) throw new Error("Catalogue request failed (" + response.status + ")");
      const rows = await response.json();
      const live = rows.map(row => ({
        id: row.id,
        t: row.name,
        d: row.description || "",
        v: row.owner_type === "platform" ? "VOSIVOSI Official Store" : (row.sellers?.business_name || "VOSIVOSI seller"),
        p: Number(row.price),
        c: row.categories?.name || "Other",
        img: row.image_urls?.[0] || "",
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
