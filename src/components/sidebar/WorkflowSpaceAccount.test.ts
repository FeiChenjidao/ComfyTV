import { screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { flushPromises } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'
import { renderWithPlugins } from '@/__tests__/renderHelpers'
import WorkflowSpaceAccount from './WorkflowSpaceAccount.vue'

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('@/api', () => ({ fetchWorkflowSpaceSession: mocks.fetch }))
const signedOut = { ok: true, configured: false, authenticated: false, email: '', username: '', display_name: '', server_url: 'http://10.9.55.167:8787', error: '', error_code: '' }
beforeEach(() => { vi.clearAllMocks(); mocks.fetch.mockResolvedValue(signedOut) })

it('automatically displays the verified ComfyUI email without separate account fields', async () => {
  mocks.fetch.mockResolvedValue({ ...signedOut, configured: true, authenticated: true, email: 'alice@example.com' })
  const onAuthenticated = vi.fn()
  renderWithPlugins(WorkflowSpaceAccount, { props: { onAuthenticated } })
  expect(await screen.findByTestId('workflow-publisher-email')).toHaveTextContent('alice@example.com')
  expect(onAuthenticated).toHaveBeenCalledOnce()
  expect(document.querySelector('input')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument()
})

it('asks users to sign in to ComfyUI and can refresh after they do', async () => {
  renderWithPlugins(WorkflowSpaceAccount)
  await flushPromises()
  const refresh = screen.getByRole('button', { name: 'Refresh login information' })
  expect(screen.getByText(/Sign in using the ComfyUI account menu/)).toBeInTheDocument()
  mocks.fetch.mockResolvedValue({ ...signedOut, authenticated: true, email: 'bob@example.com' })
  await userEvent.click(refresh)
  expect(await screen.findByTestId('workflow-publisher-email')).toHaveTextContent('bob@example.com')
})

it('shows upgrade failures and clears the previous identity on request errors', async () => {
  mocks.fetch.mockResolvedValue({ ...signedOut, ok: false, error: 'Server upgrade required' })
  renderWithPlugins(WorkflowSpaceAccount)
  expect(await screen.findByRole('alert')).toHaveTextContent('Server upgrade required')
  mocks.fetch.mockRejectedValue(new Error('Offline'))
  await userEvent.click(screen.getByRole('button', { name: 'Refresh login information' }))
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Offline'))
  expect(screen.queryByTestId('workflow-publisher-email')).not.toBeInTheDocument()
  expect(screen.queryByText(/Sign in using the ComfyUI account menu/)).not.toBeInTheDocument()
})

it('distinguishes detected email without a usable credential from being signed out', async () => {
  mocks.fetch.mockResolvedValue({ ...signedOut, ok: false, detected_email: 'alice@example.com',
    error_code: 'comfy_credential_unavailable', error: 'A login was detected but no publishing credential is available' })
  renderWithPlugins(WorkflowSpaceAccount)
  expect(await screen.findByText('alice@example.com')).toBeInTheDocument()
  expect(screen.queryByText(/Sign in using the ComfyUI account menu/)).not.toBeInTheDocument()
})
