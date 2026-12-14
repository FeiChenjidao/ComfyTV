import { screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { renderWithPlugins } from '@/__tests__/renderHelpers'
import BottomBar from './BottomBar.vue'

const mocks = vi.hoisted(() => ({
  fetchNativeWorkflowGitStatus: vi.fn(),
  saveGitExecutable: vi.fn(),
  setupNativeWorkflowGit: vi.fn(),
  fetchNativeWorkflowGitToken: vi.fn(),
  pullNativeWorkflowGit: vi.fn(),
}))

vi.mock('@/api', () => ({
  fetchWorkflowSpaceStatus: mocks.fetchNativeWorkflowGitStatus,
  fetchWorkflowSpaceSession: mocks.fetchNativeWorkflowGitToken,
  pullWorkflowSpace: mocks.pullNativeWorkflowGit,
  pushWorkflowSpace: vi.fn(),
  loginWorkflowSpace: vi.fn(), logoutWorkflowSpace: vi.fn(),
  fetchNativeWorkflowGitStatus: mocks.fetchNativeWorkflowGitStatus,
  saveGitExecutable: mocks.saveGitExecutable,
  fetchNativeWorkflowGitToken: mocks.fetchNativeWorkflowGitToken,
  pullNativeWorkflowGit: mocks.pullNativeWorkflowGit,
  pushNativeWorkflowGit: vi.fn(),
  saveNativeWorkflowGitToken: vi.fn(),
  setupNativeWorkflowGit: mocks.setupNativeWorkflowGit,
}))

vi.mock('./AssetsPopup.vue', () => ({ default: { template: '<div />' } }))
vi.mock('./WorkflowLibrary.vue', () => ({ default: { template: '<div />' } }))
vi.mock('./actions', () => ({
  QUICK_CREATE: [], SEARCH_CATEGORY_IDS: [],
  filterNodes: () => [], groupNodesByCategory: () => [],
  listBottomBarTemplates: async () => [], listBottomBarWorkflows: async () => [],
  listComfyTVNodes: async () => [], nativeWorkflowFolder: () => '',
  openWorkflowRow: vi.fn(), openWorkflowTemplateRow: vi.fn(), spawnStageAtCenter: vi.fn(),
}))

async function openGitPath() {
  renderWithPlugins(BottomBar)
  await userEvent.click(screen.getByRole('button', { name: 'Workflows' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Set Git path' }))
  return screen.getByLabelText('Set Git path')
}

it('uses the workflow space without offering Git installation or clone controls', async () => {
  mocks.fetchNativeWorkflowGitStatus.mockResolvedValue({ ok: true, source: 'registry', registry_available: true, has_git: false, is_repo: false, behind: 0, files: [] })
  renderWithPlugins(BottomBar)
  await userEvent.click(screen.getByRole('button', { name: 'Workflows' }))
  expect(await screen.findByText('Synced with the intranet workflow space')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Publisher identity' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Update templates' })).toBeEnabled()
  expect(screen.queryByRole('button', { name: 'Set Git path' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Connect team repo' })).not.toBeInTheDocument()
})

describe('manual Git path', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.fetchNativeWorkflowGitStatus.mockResolvedValue({ has_git: false, is_repo: false })
  })

  it('keeps the form open with the error so a failed path can be corrected', async () => {
    mocks.saveGitExecutable.mockResolvedValue({ ok: false, error: 'Git executable not found at this path.' })
    const input = await openGitPath()
    const submit = screen.getByRole('button', { name: 'Verify and add to PATH' })
    expect(submit).toBeDisabled()
    await userEvent.type(input, 'C:\\missing\\git.exe')
    await userEvent.click(submit)
    expect(await screen.findByRole('alert')).toHaveTextContent('Git executable not found at this path.')
    expect(input).toHaveValue('C:\\missing\\git.exe')
    expect(submit).toBeEnabled()
  })

  it('refreshes Git status after saving without requiring a backend restart', async () => {
    const input = await openGitPath()
    mocks.saveGitExecutable.mockResolvedValue({ ok: true, version: 'git version 2.47.0', path: 'C:\\Git\\cmd\\git.exe' })
    mocks.fetchNativeWorkflowGitStatus.mockResolvedValue({ has_git: true, is_repo: true, behind: 0, files: [] })
    await userEvent.type(input, 'C:\\Git\\cmd\\git.exe')
    await userEvent.click(screen.getByRole('button', { name: 'Verify and add to PATH' }))
    await waitFor(() => expect(screen.queryByLabelText('Set Git path')).not.toBeInTheDocument())
    expect(mocks.saveGitExecutable).toHaveBeenCalledWith('C:\\Git\\cmd\\git.exe')
    expect(mocks.fetchNativeWorkflowGitStatus).toHaveBeenLastCalledWith(true)
    expect(screen.getByRole('button', { name: 'Update templates' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Set Git path' })).not.toBeInTheDocument()
  })
})

describe('team repository connection status', () => {
  const disconnected = { ok: true, has_git: true, is_repo: false, token_configured: true, files: [] }

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.fetchNativeWorkflowGitToken.mockResolvedValue({ ok: true, configured: true })
    mocks.fetchNativeWorkflowGitStatus.mockResolvedValue(disconnected)
  })

  it('preserves the actual clone failure instead of overwriting it with not connected', async () => {
    mocks.setupNativeWorkflowGit.mockResolvedValue({
      ...disconnected, ok: false, error: 'Could not resolve host: github.com',
    })
    renderWithPlugins(BottomBar)
    await userEvent.click(screen.getByRole('button', { name: 'Workflows' }))
    expect(await screen.findByText('Could not resolve host: github.com')).toBeInTheDocument()
    expect(mocks.fetchNativeWorkflowGitStatus).toHaveBeenCalledTimes(1)
    expect(await screen.findByRole('button', { name: 'Connect team repo' })).toBeEnabled()
  })

  it('keeps setup request errors visible and allows retry', async () => {
    mocks.setupNativeWorkflowGit.mockRejectedValue(new Error('Setup request timed out'))
    renderWithPlugins(BottomBar)
    await userEvent.click(screen.getByRole('button', { name: 'Workflows' }))
    expect(await screen.findByText('Setup request timed out')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Connect team repo' })).toBeEnabled()
    expect(mocks.fetchNativeWorkflowGitStatus).toHaveBeenCalledTimes(1)
  })

  it('shows remote fetch failures instead of claiming the repository is synced', async () => {
    const connected = { ...disconnected, is_repo: true, ahead: 0, behind: 1, dirty: false }
    mocks.fetchNativeWorkflowGitStatus.mockResolvedValueOnce(connected).mockResolvedValue({
      ...connected,
      fetch_error: 'Failed to connect to github.com',
    })
    renderWithPlugins(BottomBar)
    await userEvent.click(screen.getByRole('button', { name: 'Workflows' }))
    expect(await screen.findByText('Failed to connect to github.com')).toBeInTheDocument()
    expect(mocks.setupNativeWorkflowGit).not.toHaveBeenCalled()
    expect(mocks.pullNativeWorkflowGit).not.toHaveBeenCalled()
  })

  it('uses the first clone result without fetching the remote again', async () => {
    const connected = { ...disconnected, is_repo: true, ahead: 0, behind: 0, dirty: false }
    mocks.setupNativeWorkflowGit.mockResolvedValue(connected)
    mocks.fetchNativeWorkflowGitStatus.mockResolvedValueOnce(disconnected).mockResolvedValue(connected)
    renderWithPlugins(BottomBar)
    await userEvent.click(screen.getByRole('button', { name: 'Workflows' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Update templates' })).toBeEnabled())
    expect(mocks.fetchNativeWorkflowGitStatus).toHaveBeenCalledExactlyOnceWith(false)
    expect(screen.queryByRole('button', { name: 'Connect team repo' })).not.toBeInTheDocument()
  })

  it('updates public templates without reading a token or opening the token dialog', async () => {
    const connected = { ...disconnected, is_repo: true, behind: 0, token_configured: false }
    mocks.fetchNativeWorkflowGitStatus.mockResolvedValue(connected)
    mocks.fetchNativeWorkflowGitToken.mockResolvedValue({ configured: false })
    mocks.pullNativeWorkflowGit.mockResolvedValue({ ...connected, pulled: true })
    renderWithPlugins(BottomBar)
    await userEvent.click(screen.getByRole('button', { name: 'Workflows' }))
    const update = await screen.findByRole('button', { name: 'Update templates' })
    await waitFor(() => expect(update).toBeEnabled())
    await userEvent.click(update)
    await waitFor(() => expect(mocks.pullNativeWorkflowGit).toHaveBeenCalledOnce())
    expect(mocks.fetchNativeWorkflowGitToken).not.toHaveBeenCalled()
    expect(screen.queryByRole('textbox', { name: /token/i })).not.toBeInTheDocument()
  })

  it('retries a manual repository connection without requiring a token', async () => {
    mocks.setupNativeWorkflowGit.mockResolvedValueOnce({ ...disconnected, ok: false, error: 'Offline' })
      .mockResolvedValue({ ...disconnected, is_repo: true })
    renderWithPlugins(BottomBar)
    await userEvent.click(screen.getByRole('button', { name: 'Workflows' }))
    const connect = await screen.findByRole('button', { name: 'Connect team repo' })
    await waitFor(() => expect(connect).toBeEnabled())
    await userEvent.click(connect)
    await waitFor(() => expect(mocks.setupNativeWorkflowGit).toHaveBeenCalledTimes(2))
    expect(mocks.fetchNativeWorkflowGitToken).not.toHaveBeenCalled()
  })

  it('does not open a token dialog when a background read fails authentication', async () => {
    mocks.setupNativeWorkflowGit.mockResolvedValue({
      ...disconnected, ok: false, error_code: 'auth_failed', error: 'Authentication failed',
    })
    renderWithPlugins(BottomBar)
    await userEvent.click(screen.getByRole('button', { name: 'Workflows' }))
    await waitFor(() => expect(mocks.setupNativeWorkflowGit).toHaveBeenCalledOnce())
    expect(mocks.fetchNativeWorkflowGitToken).not.toHaveBeenCalled()
  })

  it('still requests write credentials before workflow submission', async () => {
    mocks.fetchNativeWorkflowGitToken.mockResolvedValue({ configured: false })
    mocks.fetchNativeWorkflowGitStatus.mockResolvedValue({
      ...disconnected, is_repo: true, behind: 0, remote_workflows: ['changed.json'],
      files: [{ path: 'changed.json', kind: 'template', dirty: true, state: 'modified' }],
    })
    renderWithPlugins(BottomBar)
    await userEvent.click(screen.getByRole('button', { name: 'Workflows' }))
    const commit = await screen.findByRole('button', { name: 'Commit workflows' })
    await waitFor(() => expect(commit).toBeEnabled())
    await userEvent.click(commit)
    await waitFor(() => expect(mocks.fetchNativeWorkflowGitToken).toHaveBeenCalledOnce())
    expect(document.querySelector('input[type="password"]')).not.toBeNull()
  })
})
