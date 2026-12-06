import { useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

const NAV = [
  { to: '/', icon: '🏠', label: 'Início' },
  { to: '/relatorios', icon: '📊', label: 'Relatórios' },
  { to: '/lancamentos', icon: '💸', label: 'Lançamentos' },
  { to: '/contas', icon: '📌', label: 'Contas' },
  { to: '/planejador', icon: '🛒', label: 'Planejador' },
  { to: '/assistente', icon: '✨', label: 'Assistente' },
  { to: '/perfil', icon: '👤', label: 'Perfil' },
]

export default function Layout() {
  const { user } = useAuth()
  const [theme, setTheme] = useState(
    () => document.documentElement.dataset.theme ?? 'light',
  )

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    localStorage.setItem('theme', next)
    setTheme(next)
  }
  const initials = (user?.name ?? '?')
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="logo">💰 <span>Finanças</span></div>
        {NAV.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.to === '/'}
                   className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
            <span>{item.icon}</span>
            <span className="nav-label">{item.label}</span>
          </NavLink>
        ))}
        <div className="spacer" />
        <button className="theme-toggle" onClick={toggleTheme}
                title="Alternar tema claro/escuro">
          <span>{theme === 'dark' ? '☀️' : '🌙'}</span>
          <span className="nav-label">
            {theme === 'dark' ? 'Modo claro' : 'Modo escuro'}
          </span>
        </button>
        <div className="sidebar-user">
          <div className="avatar">{initials}</div>
          <div style={{ minWidth: 0 }}>
            <div className="name">{user?.name}</div>
            <div className="email">{user?.email}</div>
          </div>
        </div>
      </aside>
      <main className="main">
        <Outlet />
      </main>
    </div>
  )
}
