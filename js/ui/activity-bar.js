import { showToast } from './toast.js';

export function initActivityBar() {
  const icons = document.querySelectorAll('.activity-icon');
  const sidebar = document.getElementById('sidebar');
  const sidebarTitle = document.querySelector('.sidebar-title');

  const viewLabels = {
    explorer: 'Files',
    search: 'Search',
    settings: 'Settings'
  };

  icons.forEach(icon => {
    icon.addEventListener('click', () => {
      const view = icon.dataset.view;

      if (icon.classList.contains('active') && view === 'explorer') {
        sidebar.classList.toggle('collapsed');
        return;
      }

      if (sidebar.classList.contains('collapsed')) {
        sidebar.classList.remove('collapsed');
      }

      icons.forEach(i => i.classList.remove('active'));
      icon.classList.add('active');

      if (view === 'explorer') {
        sidebarTitle.textContent = 'Files';
        document.getElementById('sidebarContent').style.display = '';
      } else if (view === 'search') {
        sidebarTitle.textContent = 'Search';
        document.getElementById('sidebarContent').style.display = 'none';
        showToast('Search panel — coming soon', 'fa-solid fa-magnifying-glass');
      } else if (view === 'settings') {
        sidebarTitle.textContent = 'Settings';
        document.getElementById('sidebarContent').style.display = 'none';
        showToast('Settings — coming soon', 'fa-solid fa-sliders');
      } else {
        sidebarTitle.textContent = viewLabels[view] || view;
      }
    });
  });
}
