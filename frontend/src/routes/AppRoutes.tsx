import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import AppLayout from '../layouts/AppLayout'
import AuthLayout from '../layouts/AuthLayout'
import { GuestRoute, ProtectedRoute } from './ProtectedRoute'
import { Spinner } from '../components/ui/Card'
import LoginPage from '../pages/LoginPage'
import RegisterPage from '../pages/RegisterPage'

const DashboardPage = lazy(() => import('../pages/DashboardPage'))
const AgentsPage = lazy(() => import('../pages/AgentsPage'))
const AgentChatPage = lazy(() => import('../pages/AgentChatPage'))
const DoctorsPage = lazy(() => import('../pages/DoctorsPage'))
const AppointmentsPage = lazy(() => import('../pages/AppointmentsPage'))
const ProductsPage = lazy(() => import('../pages/ProductsPage'))
const OrdersPage = lazy(() => import('../pages/OrdersPage'))
const ConversationsPage = lazy(() => import('../pages/ConversationsPage'))
const ProfilePage = lazy(() => import('../pages/ProfilePage'))
const SettingsPage = lazy(() => import('../pages/SettingsPage'))
const AdminUsersPage = lazy(() => import('../pages/AdminUsersPage'))
const IntakePage = lazy(() => import('../pages/IntakePage'))
const NotFoundPage = lazy(() => import('../pages/NotFoundPage'))

export default function AppRoutes() {
  return (
    <Suspense fallback={<Spinner className="h-full" />}>
      <Routes>
        <Route element={<GuestRoute><AuthLayout /></GuestRoute>}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
        </Route>
        <Route element={<ProtectedRoute><AppLayout /></ProtectedRoute>}>
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/assistants" element={<AgentsPage />} />
          <Route path="/chat/clinic" element={<AgentChatPage key="clinic" agent="CLINIC" />} />
          <Route path="/chat/florist" element={<AgentChatPage key="florist" agent="FLORIST" />} />
          <Route path="/history" element={<ConversationsPage />} />
          <Route path="/intake" element={<ProtectedRoute roles={['STAFF', 'ADMIN']}><IntakePage /></ProtectedRoute>} />
          <Route path="/clinic/doctors" element={<DoctorsPage />} />
          <Route path="/clinic/appointments" element={<AppointmentsPage />} />
          <Route path="/florist/products" element={<ProductsPage />} />
          <Route path="/florist/orders" element={<OrdersPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/admin/users" element={<ProtectedRoute roles={['ADMIN']}><AdminUsersPage /></ProtectedRoute>} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </Suspense>
  )
}
