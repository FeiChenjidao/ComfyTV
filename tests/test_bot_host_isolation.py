from ComfyTV.bot.codex import CodexCodeProvider, QUIET_FEATURES
from ComfyTV.bot.guide import HOST
from ComfyTV.bot.providers import TurnRequest


def test_comfytv_codex_excludes_desktop_capabilities(monkeypatch, tmp_path):
    monkeypatch.setattr("ComfyTV.bot.codex.resolve_codex_command", lambda: ["codex"])
    monkeypatch.setattr("ComfyTV.bot.codex.read_codex_config", lambda: {
        "mcp_servers": {"desktop-plugin": {}, "comfytv": {}},
    })
    provider = CodexCodeProvider(host=HOST, home_dir=str(tmp_path))
    for resume in (None, "existing-session"):
        argv, attachments = provider._build_argv(TurnRequest(
            chat_id="test", user_text="Read the canvas", resume_token=resume,
            mcp_endpoint="http://127.0.0.1:8188/comfytv/mcp?bot_chat=test",
        ), str(tmp_path))
        assert not attachments
        for feature in QUIET_FEATURES:
            assert f"features.{feature}=false" in argv
        assert "mcp_servers.desktop-plugin.enabled=false" in argv
        assert 'mcp_servers.comfytv.url="http://127.0.0.1:8188/comfytv/mcp?bot_chat=test"' in argv
        assert "mcp_servers.comfytv.required=true" in argv
