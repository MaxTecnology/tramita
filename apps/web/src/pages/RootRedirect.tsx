import { Navigate } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { homeForRole } from '@/lib/homeForRole'

// The app address with no path (tramita.autohubs.com.br): the login, or the start of the
// profile of whoever is already signed in. The product page is autohubs.com.br/tramita, not here.
export default function RootRedirect() {
  const { user, isAuthenticated } = useAuth()
  return <Navigate to={isAuthenticated && user ? homeForRole(user.role) : '/login'} replace />
}
