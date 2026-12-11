/**
 * APP.JS - Catálogo Digital Editorial & Simulador de Preços (v3.0)
 * Sul Design • Gráfica Digital & Comunicação Visual
 * Padrões Modernos: Native <dialog>, Top-Layer Exit Fallback, Validação Acessível
 */

let supportsDisplayTransition;
function canTransitionDisplay() {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  supportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return supportsDisplayTransition;
}

function supportsTopLayerExit() {
  return Boolean(window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay());
}

async function closeTopLayerDialog(dialog) {
  if (!dialog || !dialog.open) return;

  if (!supportsTopLayerExit()) {
    dialog.setAttribute('data-closing', '');
    const animations = dialog.getAnimations({ subtree: true });
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise((r) => setTimeout(r, 600)),
      ]);
    }
    if (!dialog.hasAttribute('data-closing')) return;
    dialog.removeAttribute('data-closing');
  }

  dialog.close();
}

function setupNativeDialogEnhancements() {
  const dialogs = document.querySelectorAll('dialog.sd-dialog');

  dialogs.forEach((dialog) => {
    // Intercepta cancel (Esc / closedby) para animar saída em navegadores sem overlay/display discrete
    dialog.addEventListener('cancel', (event) => {
      if (!supportsTopLayerExit()) {
        event.preventDefault();
        closeTopLayerDialog(dialog);
      }
    });

    // Reset seguro de returnValue ao fechar
    dialog.addEventListener('close', () => {
      dialog.returnValue = '';
      dialog.removeAttribute('data-closing');
    });
  });

  // Fallback para Safari (sem suporte a closedby="any")
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const isOutside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };

    document.querySelectorAll('dialog[closedby="any"]').forEach((dialog) => {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = isOutside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && isOutside(e, dialog)) {
          closeTopLayerDialog(dialog);
        }
        pressedOutside = false;
      });
    });
  }
}

class GraphicShopApp {
  constructor() {
    this.currentCategory = 'all';
    this.searchQuery = '';
    this.currentProduct = null;
    this.calcState = {
      quantity: null,
      size: null,
      paper: null,
      finish: null,
      extras: [],
      artChoice: 'ready',
      currentTotal: 0
    };

    document.addEventListener('DOMContentLoaded', () => this.init());
  }

  init() {
    setupNativeDialogEnhancements();
    this.setupForms();
    this.loadStoreConfig();
    this.renderProducts();
    this.updateCartBadges();

    const yearEl = document.getElementById('currentYear');
    if (yearEl) yearEl.textContent = new Date().getFullYear();

    // Sincronização automática (local e nuvem)
    window.addEventListener('grafica-data-change', (e) => {
      const type = e.detail?.type;
      if (type === 'config' || type === 'cloud-pull') this.loadStoreConfig();
      if (type === 'products' || type === 'cloud-pull') this.renderProducts();
      if (type === 'cart') this.updateCartBadges();
    });

    if (window.lucide) {
      window.lucide.createIcons();
    }
  }

  setupForms() {
    // Checkout form com validação acessível (blur + clear on input + submit)
    const checkoutForm = document.getElementById('checkoutForm');
    if (checkoutForm) {
      checkoutForm.addEventListener('submit', (e) => {
        e.preventDefault();
        this.submitCartOrder();
      });

      const fieldIds = ['clientNameInput', 'clientPhoneInput', 'clientAddressInput'];
      fieldIds.forEach((id) => {
        const input = document.getElementById(id);
        if (!input) return;

        input.addEventListener('input', () => {
          this.clearFieldError(input);
        });

        input.addEventListener('blur', () => {
          if (input.value.trim().length > 0) {
            this.validateSingleField(input);
          }
        });
      });
    }

    // Tracker form
    const trackerForm = document.getElementById('trackerForm');
    if (trackerForm) {
      trackerForm.addEventListener('submit', (e) => {
        e.preventDefault();
        this.trackOrder();
      });
    }
  }

  loadStoreConfig() {
    const config = window.storage.getConfig();

    const setTxt = (id, val) => {
      const el = document.getElementById(id);
      if (el && val) el.textContent = val;
    };

    setTxt('headerStoreName', config.shortName || config.storeName);
    setTxt('footerStoreName', config.storeName);
    setTxt('footerTagline', config.tagline);
    setTxt('footerAddress', config.address);
    setTxt('footerHours', config.operatingHours);
    setTxt('cartPixKey', config.pixKey);
    setTxt('cartPixOwner', config.pixOwner);

    const whatsappUrl = `https://wa.me/${config.whatsappNumber}?text=${encodeURIComponent('Olá! Gostaria de tirar uma dúvida sobre os serviços da Sul Design.')}`;
    const floatingWhatsapp = document.getElementById('floatingWhatsapp');
    if (floatingWhatsapp) floatingWhatsapp.href = whatsappUrl;
    const btnBottomWhatsapp = document.getElementById('btnBottomWhatsapp');
    if (btnBottomWhatsapp) btnBottomWhatsapp.href = whatsappUrl;

    const artFeeBadge = document.getElementById('artFeeBadge');
    if (artFeeBadge) {
      artFeeBadge.textContent = `+ R$ ${Number(config.standardArtFee || 35).toFixed(2).replace('.', ',')}`;
    }
  }

  // ================= CATÁLOGO & BUSCA =================
  renderProducts() {
    const container = document.getElementById('productsGrid');
    const emptyState = document.getElementById('emptySearch');
    const countLabel = document.getElementById('productCount');
    if (!container) return;

    let products = window.storage.getProducts();

    if (this.currentCategory !== 'all') {
      products = products.filter((p) => p.category === this.currentCategory);
    }

    if (this.searchQuery.trim() !== '') {
      const q = this.searchQuery.toLowerCase();
      products = products.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          p.categoryLabel.toLowerCase().includes(q)
      );
    }

    if (countLabel) {
      countLabel.textContent = `${products.length} ${products.length === 1 ? 'produto disponível' : 'produtos disponíveis'}`;
    }

    if (products.length === 0) {
      container.innerHTML = '';
      if (emptyState) emptyState.classList.remove('hidden');
      if (window.lucide) window.lucide.createIcons();
      return;
    }

    if (emptyState) emptyState.classList.add('hidden');

    container.innerHTML = products
      .map((product, idx) => {
        const badgeClass =
          product.badgeType === 'hot'
            ? 'badge-hot'
            : product.badgeType === 'accent'
            ? 'badge-accent'
            : 'badge-neutral';

        const minPriceFormatted = Number(product.basePrice).toFixed(2).replace('.', ',');
        const imgPriorityAttrs =
          idx === 0 ? 'fetchpriority="high"' : 'loading="lazy"';

        return `
          <div class="product-card-slot">
            <article class="product-card group" onclick="app.openCalculator('${product.id}')">
              <div class="product-img-wrapper">
                <img
                  src="${product.image}"
                  alt="${product.name}"
                  width="400"
                  height="300"
                  ${imgPriorityAttrs}
                  decoding="async"
                >
                ${product.badge ? `<span class="absolute top-2 left-2 sm:top-3 sm:left-3 ${badgeClass}">${product.badge}</span>` : ''}
              </div>

              <div class="product-card-body">
                <div>
                  <div class="flex items-center justify-between gap-1.5 mb-1">
                    <span class="text-[10px] sm:text-[11px] font-bold text-brand-600 uppercase tracking-wider truncate">
                      ${product.categoryLabel}
                    </span>
                    <span class="product-card-turnaround text-[11px] font-semibold text-zinc-400 shrink-0">
                      ${product.turnaround}
                    </span>
                  </div>
                  <h3 class="font-display font-bold text-zinc-950 text-[0.875rem] sm:text-[1.02rem] leading-snug group-hover:text-brand-600 transition-colors">
                    ${product.name}
                  </h3>
                  <p class="product-card-desc text-xs text-zinc-500 mt-1.5 leading-relaxed">
                    ${product.description}
                  </p>
                </div>

                <div class="product-card-footer">
                  <div>
                    <span class="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-zinc-400 block leading-none mb-1">A partir de</span>
                    <div class="flex items-baseline gap-0.5 tabular-nums">
                      <span class="text-[11px] font-bold text-zinc-500">R$</span>
                      <span class="font-display text-lg sm:text-xl font-extrabold text-zinc-950 leading-none">${minPriceFormatted}</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onclick="event.stopPropagation(); app.openCalculator('${product.id}')"
                    class="product-card-cta"
                  >
                    <span>Simular</span>
                    <i data-lucide="arrow-right" class="w-3.5 h-3.5" aria-hidden="true"></i>
                  </button>
                </div>
              </div>
            </article>
          </div>
        `;
      })
      .join('');

    if (window.lucide) {
      window.lucide.createIcons();
    }
  }

  filterCategory(category, buttonEl) {
    this.currentCategory = category;

    document.querySelectorAll('.cat-chip').forEach((btn) => {
      btn.classList.remove('active');
      btn.setAttribute('aria-pressed', 'false');
    });
    if (buttonEl) {
      buttonEl.classList.add('active');
      buttonEl.setAttribute('aria-pressed', 'true');
    }

    const sectionTitle = document.getElementById('sectionTitle');
    if (sectionTitle) {
      sectionTitle.textContent = category === 'all' ? 'Catálogo de Impressos' : buttonEl.textContent.trim();
    }

    this.renderProducts();
  }

  handleSearch(val) {
    this.searchQuery = val || '';

    const desktopInput = document.getElementById('searchInput');
    const mobileInput = document.getElementById('searchInputMobile');
    if (desktopInput && desktopInput.value !== this.searchQuery) desktopInput.value = this.searchQuery;
    if (mobileInput && mobileInput.value !== this.searchQuery) mobileInput.value = this.searchQuery;

    const hasVal = this.searchQuery.trim().length > 0;
    const clearD = document.getElementById('clearSearchBtnDesktop');
    const clearM = document.getElementById('clearSearchBtnMobile');
    if (clearD) clearD.classList.toggle('hidden', !hasVal);
    if (clearM) clearM.classList.toggle('hidden', !hasVal);

    this.renderProducts();
  }

  clearSearch() {
    this.handleSearch('');
    const allChip = document.querySelector('.cat-chip[data-cat="all"]');
    this.filterCategory('all', allChip);
  }

  focusSearch() {
    const isDesktop = window.matchMedia('(min-width: 768px)').matches;
    const input = document.getElementById(isDesktop ? 'searchInput' : 'searchInputMobile');
    if (input) {
      input.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => input.focus(), 180);
    }
  }

  scrollToCatalog() {
    const el = document.getElementById('catalogo');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  scrollToTop() {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ================= SIMULADOR DE PREÇOS EM TEMPO REAL =================
  openCalculator(productId) {
    const product = window.storage.getProductById(productId);
    if (!product) return;

    this.currentProduct = product;

    const defaultQty = product.quantities.find((q) => q.popular) || product.quantities[0];
    const defaultSize =
      product.sizes && product.sizes.length > 0
        ? product.sizes.find((s) => s.popular) || product.sizes[0]
        : null;
    const defaultPaper = product.papers && product.papers.length > 0 ? product.papers[0] : null;
    const defaultFinish = product.finishes && product.finishes.length > 0 ? product.finishes[0] : null;

    this.calcState = {
      quantity: defaultQty,
      size: defaultSize,
      paper: defaultPaper,
      finish: defaultFinish,
      extras: [],
      artChoice: 'ready',
      currentTotal: 0
    };

    document.getElementById('calcProductName').textContent = product.name;
    document.getElementById('calcProductTurnaround').textContent = `Prazo estimado: ${product.turnaround}`;
    const thumb = document.getElementById('calcProductThumb');
    if (thumb) {
      thumb.src = product.image;
      thumb.alt = product.name;
    }

    // 1. Formato / Tamanho (se houver mais de 1 opção)
    const sizeSection = document.getElementById('calcSizeSection');
    const sizesContainer = document.getElementById('calcSizes');
    if (product.sizes && product.sizes.length > 1 && sizeSection && sizesContainer) {
      sizeSection.classList.remove('hidden');
      sizesContainer.innerHTML = product.sizes
        .map(
          (s) => `
          <label class="choice-row">
            <div class="flex items-center gap-2.5 text-xs font-semibold text-zinc-900">
              <input type="radio" name="calcSize" value="${s.id}" ${s.id === defaultSize.id ? 'checked' : ''} onchange="app.selectSize('${s.id}')">
              <span>${s.label}</span>
            </div>
            ${
              s.fixedPrice
                ? `<span class="font-mono text-xs font-bold text-brand-600 tabular-nums">R$ ${Number(s.fixedPrice).toFixed(2).replace('.', ',')}</span>`
                : s.multiplier && s.multiplier !== 1
                ? `<span class="text-[11px] font-bold text-zinc-500">${s.multiplier > 1 ? '+' + Math.round((s.multiplier - 1) * 100) + '%' : Math.round((s.multiplier - 1) * 100) + '%'}</span>`
                : '<span class="text-[10px] font-semibold text-zinc-400">Padrão</span>'
            }
          </label>
        `
        )
        .join('');
    } else if (sizeSection) {
      sizeSection.classList.add('hidden');
    }

    // 2. Tiragens / Quantidades (preços refletem o formato selecionado)
    this.renderQuantityOptions();

    // 3. Papéis / Materiais
    const paperSection = document.getElementById('calcPaperSection');
    const papersContainer = document.getElementById('calcPapers');
    if (product.papers && product.papers.length > 0) {
      paperSection.classList.remove('hidden');
      papersContainer.innerHTML = product.papers
        .map(
          (p, idx) => `
          <label class="choice-row">
            <div class="flex items-center gap-2.5 text-xs font-semibold text-zinc-900">
              <input type="radio" name="calcPaper" value="${p.id}" ${idx === 0 ? 'checked' : ''} onchange="app.selectPaper('${p.id}')">
              <span>${p.label}</span>
            </div>
            ${
              p.priceAdd !== 0
                ? `<span class="font-mono text-[11px] font-bold tabular-nums shrink-0 ${p.priceAdd > 0 ? 'text-brand-600' : 'text-emerald-600'}">${p.priceAdd > 0 ? '+ R$ ' + p.priceAdd.toFixed(2).replace('.', ',') : '- R$ ' + Math.abs(p.priceAdd).toFixed(2).replace('.', ',')}</span>`
                : '<span class="text-[10px] font-semibold text-zinc-400 shrink-0">Incluso</span>'
            }
          </label>
        `
        )
        .join('');
    } else {
      paperSection.classList.add('hidden');
    }

    // 4. Acabamentos
    const finishSection = document.getElementById('calcFinishSection');
    const finishesContainer = document.getElementById('calcFinishes');
    if (product.finishes && product.finishes.length > 0) {
      finishSection.classList.remove('hidden');
      finishesContainer.innerHTML = product.finishes
        .map(
          (f, idx) => `
          <label class="choice-row">
            <div class="flex items-center gap-2.5 text-xs font-semibold text-zinc-900">
              <input type="radio" name="calcFinish" value="${f.id}" ${idx === 0 ? 'checked' : ''} onchange="app.selectFinish('${f.id}')">
              <span>${f.label}</span>
            </div>
          </label>
        `
        )
        .join('');
    } else {
      finishSection.classList.add('hidden');
    }

    // 5. Reset Arte
    const artReadyRadio = document.querySelector('input[name="artChoice"][value="ready"]');
    if (artReadyRadio) artReadyRadio.checked = true;

    // 6. Extras
    const extrasSection = document.getElementById('calcExtrasSection');
    const extrasContainer = document.getElementById('calcExtras');
    if (product.extras && product.extras.length > 0) {
      extrasSection.classList.remove('hidden');
      extrasContainer.innerHTML = product.extras
        .map(
          (extra) => `
          <label class="choice-row">
            <div class="flex items-center gap-2.5 text-xs font-semibold text-zinc-900">
              <input type="checkbox" value="${extra.id}" onchange="app.toggleExtra('${extra.id}', this.checked)">
              <span>${extra.label}</span>
            </div>
            <span class="font-mono text-[11px] font-bold text-brand-600 tabular-nums shrink-0">+ R$ ${Number(extra.priceFixed).toFixed(2).replace('.', ',')}</span>
          </label>
        `
        )
        .join('');
    } else {
      extrasSection.classList.add('hidden');
    }

    this.recalculatePrice();

    const dialog = document.getElementById('calculatorModal');
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }

  renderQuantityOptions() {
    const qtyContainer = document.getElementById('calcQuantities');
    if (!qtyContainer || !this.currentProduct) return;

    const firstQtyPrice = Number(this.currentProduct.quantities[0]?.price) || 1;
    const size = this.calcState.size;

    qtyContainer.innerHTML = this.currentProduct.quantities
      .map((q) => {
        let displayPrice = Number(q.price) || 0;
        if (size) {
          if (size.fixedPrice) {
            displayPrice = Number(size.fixedPrice) * (displayPrice / firstQtyPrice);
          } else if (size.multiplier) {
            displayPrice = displayPrice * Number(size.multiplier);
          }
        }
        const isSelected = this.calcState.quantity && q.qty === this.calcState.quantity.qty;
        return `
          <button
            type="button"
            class="option-btn ${isSelected ? 'selected' : ''}"
            aria-pressed="${isSelected ? 'true' : 'false'}"
            onclick="app.selectQuantity(${q.qty}, this)"
          >
            <span class="text-xs font-extrabold text-zinc-900 leading-tight">${q.label.replace(' (Recomendado)', '')}</span>
            <span class="font-mono text-[11px] ${q.popular ? 'text-brand-600 font-bold' : 'text-zinc-500 font-semibold'} mt-0.5 tabular-nums">
              R$ ${displayPrice.toFixed(2).replace('.', ',')}
            </span>
          </button>
        `;
      })
      .join('');
  }

  selectSize(sizeId) {
    const sObj = this.currentProduct?.sizes?.find((s) => s.id === sizeId);
    if (sObj) this.calcState.size = sObj;
    this.renderQuantityOptions();
    this.recalculatePrice();
  }

  selectQuantity(qty, el) {
    const qObj = this.currentProduct?.quantities?.find((q) => q.qty === qty);
    if (!qObj) return;
    this.calcState.quantity = qObj;

    document.querySelectorAll('#calcQuantities .option-btn').forEach((btn) => {
      btn.classList.remove('selected');
      btn.setAttribute('aria-pressed', 'false');
    });
    if (el) {
      el.classList.add('selected');
      el.setAttribute('aria-pressed', 'true');
    }

    this.recalculatePrice();
  }

  selectPaper(paperId) {
    const pObj = this.currentProduct?.papers?.find((p) => p.id === paperId);
    if (pObj) this.calcState.paper = pObj;
    this.recalculatePrice();
  }

  selectFinish(finishId) {
    const fObj = this.currentProduct?.finishes?.find((f) => f.id === finishId);
    if (fObj) this.calcState.finish = fObj;
    this.recalculatePrice();
  }

  handleArtChange(choice) {
    this.calcState.artChoice = choice;
    this.recalculatePrice();
  }

  toggleExtra(extraId, isChecked) {
    const extra = this.currentProduct?.extras?.find((e) => e.id === extraId);
    if (!extra) return;

    if (isChecked) {
      if (!this.calcState.extras.some((e) => e.id === extraId)) {
        this.calcState.extras.push(extra);
      }
    } else {
      this.calcState.extras = this.calcState.extras.filter((e) => e.id !== extraId);
    }
    this.recalculatePrice();
  }

  recalculatePrice() {
    if (!this.currentProduct || !this.calcState.quantity) return;

    const config = window.storage.getConfig();
    let base = Number(this.calcState.quantity.price) || 0;

    // Ajuste de Formato / Tamanho
    if (this.calcState.size) {
      if (this.calcState.size.fixedPrice) {
        const firstQtyPrice = Number(this.currentProduct.quantities[0]?.price) || base || 1;
        const volumeFactor = base / firstQtyPrice;
        base = Number(this.calcState.size.fixedPrice) * volumeFactor;
      } else if (this.calcState.size.multiplier) {
        base = base * Number(this.calcState.size.multiplier);
      }
    }

    // Adicional do Papel
    if (this.calcState.paper && this.calcState.paper.priceAdd) {
      base += Number(this.calcState.paper.priceAdd);
    }

    // Multiplicador de Acabamento
    if (this.calcState.finish && this.calcState.finish.multiplier) {
      base = base * Number(this.calcState.finish.multiplier);
    }

    // Extras fixos
    if (this.calcState.extras && this.calcState.extras.length > 0) {
      this.calcState.extras.forEach((extra) => {
        base += Number(extra.priceFixed || 0);
      });
    }

    // Taxa de Criação de Arte
    if (this.calcState.artChoice === 'need') {
      base += Number(config.standardArtFee || 35.0);
    }

    this.calcState.currentTotal = Number(Math.max(0, base).toFixed(2));

    const valEl = document.getElementById('calcTotalValue');
    if (valEl) valEl.textContent = this.calcState.currentTotal.toFixed(2).replace('.', ',');

    const unitCostEl = document.getElementById('calcUnitCost');
    if (unitCostEl && this.calcState.quantity.qty > 0) {
      const unitVal = this.calcState.currentTotal / this.calcState.quantity.qty;
      unitCostEl.textContent = `R$ ${unitVal.toFixed(2).replace('.', ',')} / un`;
    }

    const summaryUnit = document.getElementById('calcSummaryUnit');
    if (summaryUnit) summaryUnit.textContent = this.calcState.quantity.label.replace(' (Recomendado)', '');

    const summaryTurnaround = document.getElementById('calcSummaryTurnaround');
    if (summaryTurnaround) summaryTurnaround.textContent = this.currentProduct.turnaround;
  }

  closeCalculatorModal() {
    const dialog = document.getElementById('calculatorModal');
    closeTopLayerDialog(dialog);
  }

  // ================= CARRINHO & CHECKOUT =================
  addCurrentToCart(silent = false) {
    if (!this.currentProduct || !this.calcState.quantity) return;

    const item = {
      productId: this.currentProduct.id,
      productName: this.currentProduct.name,
      quantity: this.calcState.quantity.qty,
      quantityLabel: this.calcState.quantity.label.replace(' (Recomendado)', ''),
      paper: this.calcState.paper ? this.calcState.paper.label : 'Padrão',
      finish: this.calcState.finish ? this.calcState.finish.label : 'Padrão',
      size: this.calcState.size ? this.calcState.size.label : 'Padrão',
      extras: this.calcState.extras.map((e) => e.label),
      artChoice: this.calcState.artChoice,
      artFee: this.calcState.artChoice === 'need' ? Number(window.storage.getConfig().standardArtFee || 35) : 0,
      total: this.calcState.currentTotal
    };

    window.storage.addToCart(item);
    this.updateCartBadges();

    if (!silent) {
      this.closeCalculatorModal();
      this.showToast('Item adicionado ao carrinho');
    }
  }

  async orderCurrentViaWhatsApp() {
    this.addCurrentToCart(true);
    const calcDialog = document.getElementById('calculatorModal');
    if (calcDialog && calcDialog.open) {
      calcDialog.close();
    }
    this.openCartModal();
  }

  updateCartBadges() {
    const cart = window.storage.getCart();
    const count = cart.length;
    const total = cart.reduce((acc, item) => acc + (Number(item.total) || 0), 0);

    const headerBadge = document.getElementById('cartBadge');
    if (headerBadge) {
      headerBadge.textContent = count;
      headerBadge.classList.toggle('inline-flex', count > 0);
      headerBadge.classList.toggle('hidden', count === 0);
    }

    const navBadge = document.getElementById('navCartBadge');
    if (navBadge) {
      navBadge.textContent = count;
      navBadge.classList.toggle('scale-100', count > 0);
      navBadge.classList.toggle('scale-0', count === 0);
    }

    // Barra flutuante de carrinho no mobile
    const mobileBar = document.getElementById('mobileCartBar');
    const mobileCount = document.getElementById('mobileCartCountPill');
    const mobileTotal = document.getElementById('mobileCartTotalText');
    if (mobileBar) {
      mobileBar.classList.toggle('is-hidden', count === 0);
    }
    if (mobileCount) mobileCount.textContent = count;
    if (mobileTotal) mobileTotal.textContent = `R$ ${total.toFixed(2).replace('.', ',')}`;
  }

  renderCartContent() {
    const cart = window.storage.getCart();
    const itemsList = document.getElementById('cartItemsList');
    const emptyState = document.getElementById('cartEmptyState');
    const form = document.getElementById('checkoutForm');
    const footer = document.getElementById('cartFooter');
    const totalEl = document.getElementById('cartTotalValue');
    const countLabel = document.getElementById('cartItemCountLabel');

    if (countLabel) {
      countLabel.textContent =
        cart.length === 0
          ? 'Adicione produtos para começar'
          : `${cart.length} ${cart.length === 1 ? 'item selecionado' : 'itens selecionados'}`;
    }

    if (cart.length === 0) {
      if (itemsList) itemsList.innerHTML = '';
      if (emptyState) emptyState.classList.remove('hidden');
      if (form) form.classList.add('hidden');
      if (footer) footer.classList.add('hidden');
    } else {
      if (emptyState) emptyState.classList.add('hidden');
      if (form) form.classList.remove('hidden');
      if (footer) footer.classList.remove('hidden');

      let grandTotal = 0;

      itemsList.innerHTML = cart
        .map((item) => {
          grandTotal += Number(item.total);
          return `
            <div class="p-3.5 bg-white border border-stone-200 rounded-2xl flex items-start justify-between gap-3 shadow-xs">
              <div class="flex-1 min-w-0">
                <h3 class="font-display font-bold text-zinc-950 text-sm leading-tight">${item.productName}</h3>
                <div class="text-[11px] text-zinc-500 space-y-0.5 mt-1.5 leading-relaxed">
                  <p><strong class="text-zinc-700">Tiragem:</strong> ${item.quantityLabel}${item.size && item.size !== 'Padrão' ? ` • ${item.size}` : ''}</p>
                  <p><strong class="text-zinc-700">Material:</strong> ${item.paper}</p>
                  <p><strong class="text-zinc-700">Acabamento:</strong> ${item.finish}</p>
                  <p><strong class="text-zinc-700">Arte:</strong> ${item.artChoice === 'need' ? 'Criação profissional Sul Design' : 'Arte pronta do cliente'}</p>
                </div>
                <div class="mt-2 font-mono text-sm font-bold text-brand-600 tabular-nums">
                  R$ ${Number(item.total).toFixed(2).replace('.', ',')}
                </div>
              </div>

              <button
                type="button"
                onclick="app.removeCartItem('${item.cartItemId}')"
                aria-label="Remover ${item.productName} do carrinho"
                class="w-9 h-9 rounded-xl text-zinc-400 hover:text-red-600 hover:bg-red-50 flex items-center justify-center transition shrink-0"
              >
                <i data-lucide="trash-2" class="w-4 h-4" aria-hidden="true"></i>
              </button>
            </div>
          `;
        })
        .join('');

      if (totalEl) totalEl.textContent = grandTotal.toFixed(2).replace('.', ',');
    }

    if (window.lucide) {
      window.lucide.createIcons();
    }
  }

  openCartModal() {
    this.renderCartContent();
    const dialog = document.getElementById('cartModal');
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }

  removeCartItem(cartItemId) {
    window.storage.removeFromCart(cartItemId);
    this.renderCartContent();
    this.updateCartBadges();
  }

  closeCartModal() {
    const dialog = document.getElementById('cartModal');
    closeTopLayerDialog(dialog);
  }

  toggleDeliveryAddress(isDelivery) {
    const field = document.getElementById('addressField');
    const input = document.getElementById('clientAddressInput');
    if (field) field.classList.toggle('hidden', !isDelivery);
    if (input) {
      input.required = isDelivery;
      if (!isDelivery) this.clearFieldError(input);
    }
  }

  setFieldError(input, message) {
    const errId = input.getAttribute('aria-describedby')?.split(' ')[0];
    const errEl = errId ? document.getElementById(errId) : null;
    input.setAttribute('aria-invalid', 'true');
    if (errEl) {
      errEl.textContent = message;
      errEl.classList.remove('hidden');
    }
  }

  clearFieldError(input) {
    const errId = input.getAttribute('aria-describedby')?.split(' ')[0];
    const errEl = errId ? document.getElementById(errId) : null;
    input.removeAttribute('aria-invalid');
    if (errEl) {
      errEl.textContent = '';
      errEl.classList.add('hidden');
    }
    const summary = document.getElementById('checkoutErrorSummary');
    if (summary) summary.classList.add('hidden');
  }

  validateSingleField(input) {
    const val = input.value.trim();
    if (input.id === 'clientNameInput') {
      if (val.length < 2) {
        this.setFieldError(input, 'Informe seu nome completo para identificarmos o pedido.');
        return false;
      }
    } else if (input.id === 'clientPhoneInput') {
      const digits = val.replace(/\D/g, '');
      if (digits.length < 10) {
        this.setFieldError(input, 'Informe um número de WhatsApp válido com DDD.');
        return false;
      }
    } else if (input.id === 'clientAddressInput' && input.required) {
      if (val.length < 6) {
        this.setFieldError(input, 'Preencha o endereço completo para entrega.');
        return false;
      }
    }
    this.clearFieldError(input);
    return true;
  }

  submitCartOrder() {
    const cart = window.storage.getCart();
    if (cart.length === 0) return;

    const nameInput = document.getElementById('clientNameInput');
    const phoneInput = document.getElementById('clientPhoneInput');
    const addressInput = document.getElementById('clientAddressInput');
    const artLinkInput = document.getElementById('clientArtLinkInput');
    const notesInput = document.getElementById('clientNotesInput');
    const deliveryRadio = document.querySelector('input[name="deliveryType"]:checked');
    const errorSummary = document.getElementById('checkoutErrorSummary');

    const isDelivery = deliveryRadio && deliveryRadio.value === 'entrega';
    if (addressInput) addressInput.required = isDelivery;

    const fieldsToValidate = [nameInput, phoneInput];
    if (isDelivery && addressInput) fieldsToValidate.push(addressInput);

    let firstInvalid = null;
    fieldsToValidate.forEach((field) => {
      if (field && !this.validateSingleField(field) && !firstInvalid) {
        firstInvalid = field;
      }
    });

    if (firstInvalid) {
      if (errorSummary) {
        errorSummary.textContent = 'Verifique os campos destacados abaixo antes de enviar.';
        errorSummary.classList.remove('hidden');
      }
      firstInvalid.focus();
      return;
    }

    const name = nameInput.value.trim();
    const phone = phoneInput.value.trim();
    const address = isDelivery && addressInput ? addressInput.value.trim() : '';
    const artLink = artLinkInput ? artLinkInput.value.trim() : '';
    const notes = notesInput ? notesInput.value.trim() : '';

    const grandTotal = cart.reduce((acc, item) => acc + Number(item.total), 0);
    const config = window.storage.getConfig();

    const newOrder = window.storage.createOrder({
      clientName: name,
      clientPhone: phone.replace(/\D/g, ''),
      channel: 'site',
      deliveryType: isDelivery ? 'entrega' : 'balcao',
      address,
      notes,
      artStatus: cart.some((i) => i.artChoice === 'need') ? 'need_design' : 'ready',
      artLink,
      paymentMethod: 'Pix',
      items: cart,
      total: grandTotal
    });

    window.storage.clearCart();
    this.updateCartBadges();
    const cartDialog = document.getElementById('cartModal');
    if (cartDialog && cartDialog.open) cartDialog.close();

    if (window.confetti && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      window.confetti({ particleCount: 90, spread: 70, origin: { y: 0.65 } });
    }

    // Mensagem WhatsApp formatada
    let msg = `Olá, *${config.storeName}*! Acabei de enviar um pedido pelo catálogo digital:\n\n`;
    msg += `*PEDIDO:* #${newOrder.id}\n`;
    msg += `*Cliente:* ${name}\n`;
    msg += `*WhatsApp:* ${phone}\n`;
    msg += `*Retirada:* ${isDelivery ? `Entrega em: ${address}` : 'Retirar no Balcão'}\n`;
    if (artLink) msg += `*Link da Arte:* ${artLink}\n`;
    if (notes) msg += `*Obs:* ${notes}\n`;

    msg += `\n*ITENS DO PEDIDO:*\n`;
    cart.forEach((item, idx) => {
      msg += `\n*${idx + 1}. ${item.productName}*\n`;
      msg += `• Tiragem: ${item.quantityLabel}${item.size && item.size !== 'Padrão' ? ` (${item.size})` : ''}\n`;
      msg += `• Material: ${item.paper}\n`;
      msg += `• Acabamento: ${item.finish}\n`;
      msg += `• Arte: ${item.artChoice === 'need' ? 'Criação profissional Sul Design' : 'Enviarei a arte pronta'}\n`;
      msg += `• Subtotal: R$ ${Number(item.total).toFixed(2).replace('.', ',')}\n`;
    });

    msg += `\n--------------------\n`;
    msg += `*TOTAL: R$ ${grandTotal.toFixed(2).replace('.', ',')}*\n`;
    msg += `*Pix:* ${config.pixKey} (${config.pixOwner})\n`;

    window.open(`https://wa.me/${config.whatsappNumber}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
    this.showOrderConfirmationModal(newOrder);
  }

  showOrderConfirmationModal(order) {
    const dialog = document.getElementById('confirmOrderModal');
    const summary = document.getElementById('confirmOrderSummary');
    if (!dialog || !summary) return;

    summary.innerHTML = `
      <div class="flex items-center justify-between">
        <span class="text-zinc-500 font-semibold">Código</span>
        <span class="font-mono font-bold text-brand-600">${order.id}</span>
      </div>
      <div class="flex items-center justify-between">
        <span class="text-zinc-500 font-semibold">Total</span>
        <span class="font-mono font-bold text-zinc-950">R$ ${Number(order.total).toFixed(2).replace('.', ',')}</span>
      </div>
      <div class="flex items-center justify-between">
        <span class="text-zinc-500 font-semibold">Status</span>
        <span class="px-2 py-0.5 rounded-full status-novo text-[10px] font-bold">Recebido</span>
      </div>
    `;

    if (window.lucide) window.lucide.createIcons();
    if (!dialog.open) dialog.showModal();
  }

  closeConfirmModal() {
    const dialog = document.getElementById('confirmOrderModal');
    closeTopLayerDialog(dialog);
  }

  // ================= RASTREADOR DE PEDIDOS =================
  openTrackerModal() {
    const dialog = document.getElementById('trackerModal');
    if (dialog && !dialog.open) {
      dialog.showModal();
      const input = document.getElementById('trackerInput');
      if (input) input.focus();
    }
  }

  closeTrackerModal() {
    const dialog = document.getElementById('trackerModal');
    closeTopLayerDialog(dialog);
  }

  trackOrder() {
    const input = document.getElementById('trackerInput');
    const resultBox = document.getElementById('trackerResult');
    if (!input || !resultBox) return;

    const term = input.value.trim().toUpperCase().replace(/\s/g, '');
    if (!term) {
      input.setAttribute('aria-invalid', 'true');
      resultBox.classList.remove('hidden');
      resultBox.innerHTML = `
        <div class="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold">
          Digite o código do pedido (ex: PED-1082) ou seu WhatsApp para consultar.
        </div>
      `;
      input.focus();
      return;
    }

    input.removeAttribute('aria-invalid');
    const orders = window.storage.getOrders();
    const digitsTerm = term.replace(/\D/g, '');
    const order = orders.find(
      (o) =>
        o.id.toUpperCase() === term ||
        (digitsTerm.length >= 4 && o.clientPhone && o.clientPhone.includes(digitsTerm))
    );

    resultBox.classList.remove('hidden');

    if (!order) {
      resultBox.innerHTML = `
        <div class="p-4 rounded-2xl bg-white border border-red-200 text-center space-y-1">
          <p class="font-bold text-red-700 text-xs">Pedido não encontrado para "${term}"</p>
          <p class="text-[11px] text-zinc-500">Confira o código ou fale diretamente conosco no WhatsApp.</p>
        </div>
      `;
      return;
    }

    const statusMap = {
      novo: { step: 1, label: 'Pedido recebido', color: 'text-amber-700' },
      arte: { step: 2, label: 'Conferência / criação de arte', color: 'text-purple-700' },
      producao: { step: 3, label: 'Em impressão e acabamento', color: 'text-brand-600' },
      pronto: { step: 4, label: 'Pronto para retirada', color: 'text-emerald-700' },
      entregue: { step: 5, label: 'Entregue ao cliente', color: 'text-zinc-600' },
      cancelado: { step: 0, label: 'Cancelado', color: 'text-red-600' }
    };

    const currentStatus = statusMap[order.status] || { step: 1, label: order.status, color: 'text-zinc-700' };
    const steps = ['Recebido', 'Arte', 'Produção', 'Pronto'];

    resultBox.innerHTML = `
      <div class="p-4 rounded-2xl bg-white border border-stone-200 space-y-3.5 shadow-xs">
        <div class="flex items-start justify-between gap-2 pb-2.5 border-b border-stone-100">
          <div>
            <span class="font-mono text-[11px] font-bold text-brand-600 block">${order.id}</span>
            <h2 class="font-display font-bold text-zinc-950 text-sm">${order.clientName}</h2>
          </div>
          <span class="font-mono text-xs font-bold text-zinc-900 tabular-nums">
            R$ ${Number(order.total).toFixed(2).replace('.', ',')}
          </span>
        </div>

        <div>
          <span class="text-[11px] text-zinc-500 font-semibold block">Status atual</span>
          <p class="text-sm font-extrabold ${currentStatus.color} mt-0.5">${currentStatus.label}</p>
        </div>

        <div class="grid grid-cols-4 gap-1.5 pt-1">
          ${steps
            .map((label, idx) => {
              const stepNum = idx + 1;
              const active = currentStatus.step >= stepNum;
              const barColor =
                stepNum === 4 && active ? 'bg-emerald-500' : active ? 'bg-brand-500' : 'bg-stone-200';
              const textColor =
                stepNum === 4 && active ? 'text-emerald-700' : active ? 'text-zinc-900' : 'text-zinc-400';
              return `
                <div class="text-center">
                  <div class="h-1.5 rounded-full mb-1.5 ${barColor}"></div>
                  <span class="text-[10px] font-bold ${textColor}">${label}</span>
                </div>
              `;
            })
            .join('')}
        </div>

        <div class="text-[11px] text-zinc-600 bg-[#FAF9F6] p-3 rounded-xl border border-stone-200/80 space-y-1">
          <p><strong class="text-zinc-800">Itens:</strong> ${order.items.map((i) => `${i.quantityLabel} ${i.productName}`).join(', ')}</p>
          <p><strong class="text-zinc-800">Retirada:</strong> ${order.deliveryType === 'balcao' ? 'Balcão da Sul Design' : 'Entrega no endereço'}</p>
        </div>
      </div>
    `;
  }

  // ================= UTILITÁRIOS =================
  copyPixKey() {
    const config = window.storage.getConfig();
    navigator.clipboard
      .writeText(config.pixKey)
      .then(() => this.showToast('Chave Pix copiada'))
      .catch(() => this.showToast(`Chave Pix: ${config.pixKey}`));
  }

  openCustomQuoteWhatsApp() {
    const config = window.storage.getConfig();
    const msg = 'Olá! Gostaria de solicitar um orçamento sob medida para comunicação visual / material gráfico.';
    window.open(`https://wa.me/${config.whatsappNumber}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
  }

  showToast(msg) {
    const existing = document.getElementById('toastNotice');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.id = 'toastNotice';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.className =
      'fixed top-5 left-1/2 -translate-x-1/2 bg-zinc-950 text-white text-xs font-bold px-4 py-3 rounded-full shadow-xl z-[200] flex items-center gap-2 border border-zinc-800 transition-all duration-200 opacity-0 -translate-y-2';
    toast.textContent = msg;
    document.body.appendChild(toast);

    requestAnimationFrame(() => {
      toast.classList.remove('opacity-0', '-translate-y-2');
    });

    setTimeout(() => {
      toast.classList.add('opacity-0', '-translate-y-2');
      setTimeout(() => toast.remove(), 220);
    }, 2600);
  }
}

window.app = new GraphicShopApp();
