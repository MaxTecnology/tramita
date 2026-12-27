import { lazy, Suspense } from 'react'
import { createBrowserRouter, Navigate } from 'react-router-dom'
import { ProtectedRoute } from '@/components/ProtectedRoute'
import AppLayout from '@/components/AppLayout'
import Login from '@/pages/Login'
import NotFound from '@/pages/NotFound'
import RootRedirect from '@/pages/RootRedirect'
import Register from '@/pages/Register'
import ForgotPassword from '@/pages/ForgotPassword'
import SetPassword from '@/pages/SetPassword'
import MasterLayout from '@/pages/master/Layout'
import MasterDashboard from '@/pages/master/Dashboard'
import MasterPlans from '@/pages/master/Plans'
import MasterOrganizations from '@/pages/master/Organizations'
import MasterOrganizationDetail from '@/pages/master/OrganizationDetail'
import OrgSubscription from '@/pages/org/Subscription'
import Board from '@/pages/app/Board'
import Clients from '@/pages/app/Clients'
import ClientImport from '@/pages/app/clients/ClientImport'
import Users from '@/pages/app/Users'
import UserTransfer from '@/pages/app/UserTransfer'
import SettingsHub from '@/pages/app/settings/SettingsHub'
import SettingsLayout from '@/pages/app/settings/SettingsLayout'
import Templates from '@/pages/app/settings/Templates'
import Notifications from '@/pages/app/settings/Notifications'
import AppSubscription from '@/pages/app/settings/Subscription'
import Profile from '@/pages/app/settings/Profile'
import OfficeLogo from '@/pages/app/settings/OfficeLogo'
import Departments from '@/pages/app/settings/Departments'
import Holidays from '@/pages/app/settings/Holidays'
import OSModels from '@/pages/app/settings/OSModels'
import DelayReasons from '@/pages/app/settings/DelayReasons'
import OSModelForm from '@/pages/app/settings/OSModelForm'
import TemplateImport from '@/pages/app/settings/TemplateImport'
import RecurringTemplates from '@/pages/app/settings/RecurringTemplates'
import RecurringTemplateForm from '@/pages/app/settings/RecurringTemplateForm'
import RecurringTemplateManage from '@/pages/app/settings/RecurringTemplateManage'
import RecurringGenerationConsole from '@/pages/app/settings/RecurringGenerationConsole'
import ClientUsers from '@/pages/app/settings/ClientUsers'
import ClientUserForm from '@/pages/app/settings/ClientUserForm'
import ProcessTemplates from '@/pages/app/settings/ProcessTemplates'
import ProcessTemplateForm from '@/pages/app/settings/ProcessTemplateForm'
import OSList from '@/pages/app/OSList'
import DashboardMetrics from '@/pages/app/DashboardMetrics'
import Processes from '@/pages/app/Processes'
import Requests from '@/pages/app/Requests'
import Tasks from '@/pages/app/Tasks'
import DocumentReaderQueue from '@/pages/app/document-reader/ReviewQueue'
import UnpaidGuides from '@/pages/app/UnpaidGuides'
import DocumentModels from '@/pages/app/settings/DocumentModels'
import DocumentModelForm from '@/pages/app/settings/DocumentModelForm'

const PortalLayout = lazy(() => import('@/pages/portal/Layout'))
const PortalBoards = lazy(() => import('@/pages/portal/Boards'))
const PortalBoard = lazy(() => import('@/pages/portal/Board'))
const PortalProfile = lazy(() => import('@/pages/portal/Profile'))
const PortalRequests = lazy(() => import('@/pages/portal/Requests'))
const PortalConversations = lazy(() => import('@/pages/portal/Conversations'))
const PortalMore = lazy(() => import('@/pages/portal/More'))
const PortalNotifications = lazy(() => import('@/pages/portal/Notifications'))
const AppNotifications = lazy(() => import('@/pages/app/Notifications'))
const PortalHome = lazy(() => import('@/pages/portal/Home'))
const PortalReceivedDocuments = lazy(() => import('@/pages/portal/ReceivedDocuments'))
const PortalReceivedDocumentDetail = lazy(() => import('@/pages/portal/ReceivedDocumentDetail'))
const PortalSendDocuments = lazy(() => import('@/pages/portal/SendDocuments'))

const ORG_ROLES = ['ORG_ADMIN', 'ORG_MANAGER', 'ORG_MEMBER']
const MANAGER_ROLES = ['ORG_ADMIN', 'ORG_MANAGER']
const ADMIN_ROLES = ['ORG_ADMIN']

export const router = createBrowserRouter([
  { path: '/', element: <RootRedirect /> },
  { path: '/login', element: <Login /> },
  { path: '/register', element: <Register /> },
  { path: '/esqueci-senha', element: <ForgotPassword /> },
  { path: '/senha', element: <SetPassword /> },
  {
    path: '/master',
    element: <MasterLayout />,
    children: [
      { index: true, element: <Navigate to="/master/dashboard" replace /> },
      { path: 'dashboard', element: <MasterDashboard /> },
      { path: 'plans', element: <MasterPlans /> },
      { path: 'organizations', element: <MasterOrganizations /> },
      { path: 'organizations/:id', element: <MasterOrganizationDetail /> },
    ],
  },
  { path: '/org/subscription', element: <OrgSubscription /> },
  {
    path: '/app',
    element: (
      <ProtectedRoute allowedRoles={ORG_ROLES}>
        <AppLayout />
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <Navigate to="/app/dashboard" replace /> },
      { path: 'dashboard', element: <DashboardMetrics /> },
      { path: 'processes', element: <Processes /> },
      { path: 'tasks', element: <Tasks /> },
      {
        path: 'os',
        element: (
          <ProtectedRoute allowedRoles={ORG_ROLES}>
            <OSList />
          </ProtectedRoute>
        ),
      },
      { path: 'requests', element: <Requests /> },
      { path: 'document-reader', element: <DocumentReaderQueue /> },
      { path: 'guides', element: <UnpaidGuides /> },
      { path: 'board/:boardId', element: <Board /> },
      {
        path: 'clients',
        element: (
          <ProtectedRoute allowedRoles={MANAGER_ROLES}>
            <Clients />
          </ProtectedRoute>
        ),
      },
      {
        path: 'clients/import',
        element: (
          <ProtectedRoute allowedRoles={MANAGER_ROLES}>
            <ClientImport />
          </ProtectedRoute>
        ),
      },
      {
        path: 'users',
        element: (
          <ProtectedRoute allowedRoles={ADMIN_ROLES}>
            <Users />
          </ProtectedRoute>
        ),
      },
      {
        path: 'users/:id/transfer',
        element: (
          <ProtectedRoute allowedRoles={ADMIN_ROLES}>
            <UserTransfer />
          </ProtectedRoute>
        ),
      },
      {
        // Settings pages share the side menu; each page keeps its own role check below
        element: (
          <ProtectedRoute allowedRoles={MANAGER_ROLES}>
            <SettingsLayout />
          </ProtectedRoute>
        ),
        children: [
          {
            path: 'settings',
            element: (
              <ProtectedRoute allowedRoles={MANAGER_ROLES}>
                <SettingsHub />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/templates',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <Templates />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/notifications',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <Notifications />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/subscription',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <AppSubscription />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/holidays',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <Holidays />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/office-logo',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <OfficeLogo />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/departments',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <Departments />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/recurring-templates',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <RecurringTemplates />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/recurring-templates/new',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <RecurringTemplateForm />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/recurring-templates/:id/edit',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <RecurringTemplateForm />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/recurring-templates/:id/manage',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <RecurringTemplateManage />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/recurring-generation',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <RecurringGenerationConsole />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/delay-reasons',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <DelayReasons />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/os-models',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <OSModels />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/os-models/new',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <OSModelForm />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/os-models/:id/edit',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <OSModelForm />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/template-import',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <TemplateImport />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/process-templates',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <ProcessTemplates />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/document-models',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <DocumentModels />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/document-models/new',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <DocumentModelForm />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/document-models/:id/edit',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <DocumentModelForm />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/process-templates/new',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <ProcessTemplateForm />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/process-templates/:id/edit',
            element: (
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <ProcessTemplateForm />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/client-users',
            element: (
              <ProtectedRoute allowedRoles={MANAGER_ROLES}>
                <ClientUsers />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/client-users/new',
            element: (
              <ProtectedRoute allowedRoles={MANAGER_ROLES}>
                <ClientUserForm />
              </ProtectedRoute>
            ),
          },
          {
            path: 'settings/client-users/:id/edit',
            element: (
              <ProtectedRoute allowedRoles={MANAGER_ROLES}>
                <ClientUserForm />
              </ProtectedRoute>
            ),
          },
        ],
      },
      { path: 'perfil', element: <Profile /> },
      { path: 'notifications', element: <AppNotifications /> },
    ],
  },
  {
    path: '/portal',
    element: (
      <ProtectedRoute allowedRoles={['CLIENT']}>
        <Suspense fallback={<div className="flex items-center justify-center h-screen text-muted-foreground">Carregando...</div>}>
          <PortalLayout />
        </Suspense>
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <Navigate to="/portal/home" replace /> },
      { path: 'home', element: <PortalHome /> },
      { path: 'documents', element: <PortalReceivedDocuments /> },
      { path: 'documents/:id', element: <PortalReceivedDocumentDetail /> },
      { path: 'send', element: <PortalSendDocuments /> },
      { path: 'board', element: <PortalBoards /> },
      { path: 'board/:boardId', element: <PortalBoard /> },
      { path: 'requests', element: <PortalRequests /> },
      { path: 'conversations', element: <PortalConversations /> },
      { path: 'more', element: <PortalMore /> },
      // Old screens: the task list left the portal; protocols became "Documentos recebidos"
      { path: 'tasks', element: <Navigate to="/portal/documents" replace /> },
      { path: 'protocols', element: <Navigate to="/portal/documents" replace /> },
      { path: 'profile', element: <PortalProfile /> },
      { path: 'notifications', element: <PortalNotifications /> },
    ],
  },
  { path: '*', element: <NotFound /> },
])
