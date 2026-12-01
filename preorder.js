(function () {
    'use strict';

    var ORDERS_KEY = 'erasync_orders';

    function peso(n) { return '₱ ' + Number(n).toLocaleString('en-PH'); }
    function toNumber(txt) { return parseInt(String(txt).replace(/[^0-9]/g, ''), 10) || 0; }
    function $(sel, ctx) { return (ctx || document).querySelector(sel); }
    function $$(sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); }

    function showToast(msg) {
        var t = document.getElementById('erasyncToast');
        if (!t) {
            t = document.createElement('div');
            t.id = 'erasyncToast';
            t.className = 'erasync-toast';
            document.body.appendChild(t);
        }
        t.textContent = msg;
        void t.offsetWidth;                 
        t.classList.add('show');
        clearTimeout(t._timer);
        t._timer = setTimeout(function () { t.classList.remove('show'); }, 2400);
    }

    function openModal(el)  { if (el) el.classList.add('open'); }
    function closeModal(el) { if (el) el.classList.remove('open'); }

    var confirmed = new Map();   
    var TIMELINE = [
        { title: 'Order Submitted',  desc: 'Your pre-order has been received.' },
        { title: 'Under Review',     desc: 'Admin is checking stock and details.' },
        { title: 'Ready for Pickup', desc: 'You will be notified when it is ready.' },
        { title: 'Completed',        desc: 'Item claimed and pre-order closed.' }
    ];

    function init() {
        var cards         = $$('.preorder-card');
        var proceedBtn    = $('.proceed-btn');
        var summaryModal  = $('#summaryModal');
        var statusModal   = $('#statusModal');
        var summaryList   = $('#summaryList');
        var summaryTotal  = $('#summaryTotal');
        var statusItems   = $('#statusItems');
        var statusTotal   = $('#statusTotal');
        var statusOrderId = $('#statusOrderId');
        var statusDate    = $('#statusDate');
        var statusBadge   = $('#statusBadge');
        var statusTimeline= $('#statusTimeline');
        var okayProceed   = $('#okayProceed');
        var backToEdit    = $('#backToEdit');
        var newPreorder   = $('#newPreorder');
        var goDashboard   = $('#goDashboard');
        var closeSummary  = $('#closeSummary');
        var closeStatus   = $('#closeStatus');

        if(!cards.length) return;

        cards.forEach(function (card) {
            var btn    = $('.confirm-preorder-btn', card);
            var select = $('.small-select', card);
            var qty    = $('.small-input', card);
            var id     = card.dataset.productId;

            if (!btn) return;
            btn.dataset.originalHtml = btn.innerHTML;

            btn.addEventListener('click', function () {
                if (confirmed.has(id)) {
                    confirmed.delete(id);
                    card.classList.remove('confirmed');
                    btn.classList.remove('confirmed');
                    btn.innerHTML = btn.dataset.originalHtml;
                    select.disabled = false;
                    qty.disabled = false;
                    showToast('Item removed from your pre-order.');
                    return;
                }

                var name  = $('h3', card).textContent.trim();
                var price = toNumber($('.price', card).textContent);
                var q = parseInt(qty.value, 10);
                if (isNaN(q) || q < 1) q = 1;
                if (q > 10) q = 10;
                qty.value = q;

                confirmed.set(id, {
                    id: id, name: name, price: price,
                    size: select.value, qty: q, subtotal: price * q
                });

                card.classList.add('confirmed');
                btn.classList.add('confirmed');
                btn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg> Confirmed';
                
                select.disabled = true;
                qty.disabled = true;
                showToast(name + ' confirmed (' + select.value + ' × ' + q + ')');
            });
        });

        if(proceedBtn) {
            proceedBtn.addEventListener('click', function () {
                if (confirmed.size === 0) {
                    showToast('Please confirm at least one item first.');
                    return;
                }
                renderSummary();
                openModal(summaryModal);
            });
        }

        function renderSummary() {
            summaryList.innerHTML = '';
            var total = 0;
            confirmed.forEach(function (item) {
                total += item.subtotal;
                summaryList.appendChild(makeItemRow(item));
            });
            summaryTotal.textContent = peso(total);
        }

        function makeItemRow(item) {
            var row = document.createElement('div');
            row.className = 'summary-item';
            row.innerHTML = `
                <div>
                    <h4>${item.name}</h4>
                    <p>Size: ${item.size} · Qty: ${item.qty}</p>
                </div>
                <span class="summary-item-price">${peso(item.subtotal)}</span>
            `;
            return row;
        }

        if(backToEdit) backToEdit.addEventListener('click', function () { closeModal(summaryModal); });

        if(okayProceed) {
            okayProceed.addEventListener('click', function () {
                if (confirmed.size === 0) {
                    closeModal(summaryModal);
                    return;
                }
                var order = buildOrder();
                saveOrder(order);
                closeModal(summaryModal);
                renderStatus(order);
                openModal(statusModal);
            });
        }

        function buildOrder() {
            var items = [];
            var total = 0;
            confirmed.forEach(function (item) {
                items.push({
                    productId: item.id, name: item.name, size: item.size,
                    qty: item.qty, price: item.price, subtotal: item.subtotal
                });
                total += item.subtotal;
            });
            var now  = new Date();
            var rand = Math.floor(1000 + Math.random() * 9000);
            return {
                id: 'PO-' + now.getFullYear() + String(now.getMonth() + 1).padStart(2, '0') + '-' + rand,
                date: now.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }),
                status: 'Pending Approval',
                step: 1, 
                total: total,
                items: items
            };
        }

        function saveOrder(order) {
            try {
                var orders = JSON.parse(localStorage.getItem(ORDERS_KEY) || '[]');
                orders.push(order);
                localStorage.setItem(ORDERS_KEY, JSON.stringify(orders));
            } catch (e) {
                console.warn('Could not save order to localStorage:', e);
            }
        }

        function renderStatus(order) {
            statusOrderId.textContent = order.id;
            statusDate.textContent    = order.date;
            statusBadge.textContent   = order.status;

            statusItems.innerHTML = '';
            order.items.forEach(function (item) {
                statusItems.appendChild(makeItemRow(item));
            });
            statusTotal.textContent = peso(order.total);
            renderTimeline(order.step);
        }

        function renderTimeline(activeStep) {
            statusTimeline.innerHTML = '';
            TIMELINE.forEach(function (step, i) {
                var stepNum = i + 1;
                var el = document.createElement('div');
                el.className = 'timeline-step' + (stepNum <= activeStep ? ' done' : '');
                el.innerHTML = `
                    <span class="timeline-dot"></span>
                    <div class="timeline-content">
                        <h5>${step.title}</h5>
                        <p>${step.desc}</p>
                    </div>
                `;
                statusTimeline.appendChild(el);
            });
        }

        if(newPreorder) {
            newPreorder.addEventListener('click', function () {
                confirmed.clear();
                cards.forEach(function (card) {
                    var btn = $('.confirm-preorder-btn', card);
                    var select = $('.small-select', card);
                    var qty = $('.small-input', card);
                    card.classList.remove('confirmed');
                    if (btn) {
                        btn.classList.remove('confirmed');
                        btn.innerHTML = btn.dataset.originalHtml;
                    }
                    if (select) { select.disabled = false; select.selectedIndex = 0; }
                    if (qty) { qty.disabled = false; qty.value = 1; }
                });
                closeModal(statusModal);
                showToast('Ready for a new pre-order.');
                window.scrollTo({ top: 0, behavior: 'smooth' });
            });
        }

        if(goDashboard) {
            goDashboard.addEventListener('click', function () {
                window.location.href = 'dashboard.html'; 
            });
        }

        if(closeSummary) closeSummary.addEventListener('click', function () { closeModal(summaryModal); });
        if(closeStatus) closeStatus.addEventListener('click',  function () { closeModal(statusModal); });
        [summaryModal, statusModal].forEach(function (overlay) {
            if(overlay) {
                overlay.addEventListener('click', function (e) {
                    if (e.target === overlay) closeModal(overlay);
                });
            }
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();