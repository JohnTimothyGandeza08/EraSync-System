// ERASync - Shared JavaScript
document.addEventListener('DOMContentLoaded', () => {
    const bellIcon = document.getElementById('bellIcon');
    const notifDropdown = document.getElementById('notifDropdown');

    if (bellIcon && notifDropdown) {
        bellIcon.addEventListener('click', (e) => {
            e.stopPropagation();
            const isOpen = notifDropdown.style.display === 'block';
            notifDropdown.style.display = isOpen ? 'none' : 'block';
            bellIcon.setAttribute('aria-expanded', String(!isOpen));
        });

        window.addEventListener('click', (e) => {
            if (!notifDropdown.contains(e.target) && e.target !== bellIcon) {
                notifDropdown.style.display = 'none';
                bellIcon.setAttribute('aria-expanded', 'false');
            }
        });

        window.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && notifDropdown.style.display === 'block') {
                notifDropdown.style.display = 'none';
                bellIcon.setAttribute('aria-expanded', 'false');
                bellIcon.focus();
            }
        });
    }

    const orderList = document.getElementById('userOrderList');
    let orderToCancelId = null;

    function renderUserOrders() {
        if (!orderList) return; 

        const orders = JSON.parse(localStorage.getItem('erasync_orders') || '[]');
        orderList.innerHTML = ''; 

        if (orders.length === 0) {
            orderList.innerHTML = '<p style="color: #ccc; font-style: italic;">You have no active pre-orders.</p>';
            return;
        }

        orders.reverse();

        orders.forEach(order => {
            let badgeStyle = 'background-color: rgba(251, 191, 36, 0.15); color: #fbbf24; border: 1px solid rgba(251, 191, 36, 0.4);';
            if (order.status.includes('Ready')) badgeStyle = 'background-color: rgba(59, 130, 246, 0.15); color: #3b82f6; border: 1px solid rgba(59, 130, 246, 0.4);';
            if (order.status.includes('Completed')) badgeStyle = 'background-color: rgba(74, 222, 128, 0.15); color: #4ade80; border: 1px solid rgba(74, 222, 128, 0.4);';

            let itemsHtml = order.items.map(item => `
                <div class="detail-row" style="margin-bottom: 5px;">
                    <span class="label" style="width: auto; margin-right: 15px;">${item.qty}x ${item.name}</span>
                    <span class="price" style="font-size: 0.8rem;">Size: ${item.size}</span>
                </div>
            `).join('');

            const card = document.createElement('div');
            card.className = 'preorder-card';
            card.style.flexDirection = 'column';
            card.style.gap = '15px';
            card.style.padding = '20px';

            card.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px dashed rgba(255,255,255,0.2); padding-bottom: 12px;">
                    <div>
                        <h3 style="margin: 0; font-size: 1.1rem;">Order #${order.id}</h3>
                        <p class="category" style="margin: 2px 0 0 0;">${order.date}</p>
                    </div>
                    <span class="status-badge" style="${badgeStyle} padding: 4px 12px; border-radius: 12px; font-size: 0.7rem; font-weight: 800; font-style: italic;">
                        ${order.status}
                    </span>
                </div>
                
                <div>
                    ${itemsHtml}
                </div>

                <div style="display: flex; justify-content: space-between; align-items: center; border-top: 1px dashed rgba(255,255,255,0.2); padding-top: 12px; margin-top: 5px;">
                    <span class="label" style="font-size: 0.85rem; color: #fff;">Total Amount:</span>
                    <span class="price" style="font-size: 1.2rem; font-weight: 900;">₱ ${order.total}</span>
                </div>
                
                ${order.status === 'Pending Approval' ? `
                    <div style="text-align: right; margin-top: 5px;">
                        <button onclick="promptCancel('${order.id}')" style="background: transparent; color: #ff6b6b; border: 1px solid rgba(255,107,107,0.4); border-radius: 15px; padding: 6px 16px; font-size: 0.75rem; font-weight: bold; font-style: italic; cursor: pointer; transition: 0.3s;" onmouseover="this.style.background='rgba(255,107,107,0.1)'" onmouseout="this.style.background='transparent'">
                            Cancel Pre-Order
                        </button>
                    </div>
                ` : ''}
            `;

            orderList.appendChild(card);
        });
    }

    window.promptCancel = function(orderId) {
        orderToCancelId = orderId;
        const modal = document.getElementById('cancelConfirmModal');
        if (modal) modal.classList.add('open');
    };

    const keepOrderBtn = document.getElementById('keepOrderBtn');
    const confirmCancelBtn = document.getElementById('confirmCancelBtn');
    const cancelModal = document.getElementById('cancelConfirmModal');

    if (keepOrderBtn && cancelModal) {
        keepOrderBtn.addEventListener('click', function() {
            cancelModal.classList.remove('open');
            orderToCancelId = null;
        });
    }

    if (confirmCancelBtn && cancelModal) {
        confirmCancelBtn.addEventListener('click', function() {
            if (!orderToCancelId) return;
            let orders = JSON.parse(localStorage.getItem('erasync_orders') || '[]');
            orders = orders.filter(order => order.id !== orderToCancelId);
            localStorage.setItem('erasync_orders', JSON.stringify(orders));
            cancelModal.classList.remove('open');
            orderToCancelId = null;
            renderUserOrders();
        });
    }

    renderUserOrders();

    const searchInput = document.querySelector('.search-box input');
    const categorySelect = document.getElementById('filterCategory');
    const sizeSelect = document.getElementById('filterSize');
    const resetBtn = document.querySelector('.reset-btn');
    const productGrid = document.querySelector('.product-grid');
    
    if (productGrid) { 
        const productCards = document.querySelectorAll('.product-card');

        function filterProducts() {
            const searchTerm = searchInput.value.toLowerCase().trim();
            const selectedCategory = categorySelect.value;
            const selectedSize = sizeSelect.value;
            let visibleCount = 0;

            productCards.forEach(card => {
                const title = card.querySelector('h3').textContent.toLowerCase();
                const categoryText = card.querySelector('.category').textContent; 
                
                const matchesSearch = title.includes(searchTerm);
                const matchesCategory = selectedCategory === 'All' || categoryText.includes(selectedCategory);

                let matchesSize = true;
                if (selectedSize !== 'All') {
                    const sizeOptions = Array.from(card.querySelectorAll('.size-select option')).map(opt => opt.value);
                    matchesSize = sizeOptions.includes(selectedSize);
                }

                if (matchesSearch && matchesCategory && matchesSize) {
                    card.style.display = 'flex'; 
                    visibleCount++;
                } else {
                    card.style.display = 'none';
                }
            });

            let emptyMsg = document.getElementById('no-products-msg');
            if (visibleCount === 0) {
                if (!emptyMsg) {
                    emptyMsg = document.createElement('div');
                    emptyMsg.id = 'no-products-msg';
                    emptyMsg.style.cssText = 'grid-column: 1 / -1; text-align: center; color: #fff; padding: 40px; font-style: italic; font-weight: bold; font-size: 1.2rem;';
                    emptyMsg.textContent = 'No uniforms found matching your filters.';
                    productGrid.appendChild(emptyMsg);
                }
            } else if (emptyMsg) {
                emptyMsg.remove();
            }
        }

        if(searchInput) searchInput.addEventListener('input', filterProducts);
        if(categorySelect) categorySelect.addEventListener('change', filterProducts);
        if(sizeSelect) sizeSelect.addEventListener('change', filterProducts);

        if(resetBtn) {
            resetBtn.addEventListener('click', () => {
                searchInput.value = '';
                categorySelect.value = 'All';
                sizeSelect.value = 'All';
                filterProducts(); 
            });
        }

        const preorderBtns = document.querySelectorAll('.preorder-btn');
        let dashboardPreorders = JSON.parse(localStorage.getItem('erasync_dashboard_preorders') || '[]');

        function setPreorderState(btn, isPreordered) {
            if (isPreordered) {
                btn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg> Pre-Ordered`;
                btn.style.background = 'linear-gradient(to right, #22c55e, #16a34a)'; 
                btn.style.boxShadow = '0 0 10px rgba(34, 197, 94, 0.5)';
            } else {
                btn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="21" r="1"></circle><circle cx="20" cy="21" r="1"></circle><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path></svg> Pre-Order`;
                btn.style.background = 'linear-gradient(to right, #3B82F6, #8B5CF6)'; 
                btn.style.boxShadow = 'none';
            }
        }

        preorderBtns.forEach(btn => {
            const card = btn.closest('.product-card');
            const productId = card.getAttribute('data-product-id');
            
            if (dashboardPreorders.includes(productId)) {
                setPreorderState(btn, true);
            }

            btn.addEventListener('click', () => {
                const isPreordered = dashboardPreorders.includes(productId);
                
                if (isPreordered) {
                    dashboardPreorders = dashboardPreorders.filter(id => id !== productId);
                    setPreorderState(btn, false);
                } else {
                    dashboardPreorders.push(productId);
                    setPreorderState(btn, true);
                }
                localStorage.setItem('erasync_dashboard_preorders', JSON.stringify(dashboardPreorders));
            });
        });
    }
});