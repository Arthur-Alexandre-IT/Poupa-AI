import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import { ToastProvider } from './context/ToastContext'
import Layout from './components/Layout'
import Login from './pages/Login'
import ResetPassword from './pages/ResetPassword'
import Overview from './pages/Overview'
import Charts from './pages/Charts'
import Transactions from './pages/Transactions'
import Bills from './pages/Bills'
import PurchasePlans from './pages/PurchasePlans'
import Assistant from './pages/Assistant'
import Profile from './pages/Profile'

function Protected({ children }: { children: JSX.Element }) {
  const { user, loading } = useAuth()
  if (loading) return null
  return user ? children : <Navigate to="/login" replace />
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<Login />} />
            {/* Pública: quem esqueceu a senha não está autenticado */}
            <Route path="/redefinir-senha" element={<ResetPassword />} />
            <Route element={<Protected><Layout /></Protected>}>
              <Route path="/" element={<Overview />} />
              <Route path="/relatorios" element={<Charts />} />
              <Route path="/lancamentos" element={<Transactions />} />
              <Route path="/contas" element={<Bills />} />
              <Route path="/planejador" element={<PurchasePlans />} />
              <Route path="/assistente" element={<Assistant />} />
              <Route path="/perfil" element={<Profile />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ToastProvider>
  )
}
