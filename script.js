// ERASync - Shared JavaScript
// Handles the notification bell dropdown across all pages.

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

        // Close on outside click
        window.addEventListener('click', (e) => {
            if (!notifDropdown.contains(e.target) && e.target !== bellIcon) {
                notifDropdown.style.display = 'none';
                bellIcon.setAttribute('aria-expanded', 'false');
            }
        });

        // Close on Escape key (accessibility)
        window.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && notifDropdown.style.display === 'block') {
                notifDropdown.style.display = 'none';
                bellIcon.setAttribute('aria-expanded', 'false');
                bellIcon.focus();
            }
        });
    }
});