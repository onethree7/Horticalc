from fastapi.testclient import TestClient

from horticalc import __version__
from tests.frontend_assets import frontend_modules

EXPECTED_CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
    "connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
)


def test_root_leads_to_the_interface(api_client: TestClient) -> None:
    response = api_client.get("/")
    assert response.status_code == 200
    assert response.url.path == "/next/"
    assert response.text.count('type="module"') == 1
    assert 'src="main.js"' in response.text


def test_frontend_serves_every_es_module(api_client: TestClient) -> None:
    for source in frontend_modules():
        response = api_client.get(f"/{source}")
        assert response.status_code == 200, source
        assert response.text.strip(), source


def test_frontend_shell_and_assets_always_revalidate(api_client: TestClient) -> None:
    for path in ("/next/", "/next/style.css", "/next/main.js", "/app/api.js", "/i18n/runtime.js", "/request_gate.js"):
        response = api_client.get(path)

        assert response.status_code == 200, path
        assert response.headers["cache-control"] == "no-cache", path
        cached_response = api_client.get(path, headers={"if-none-match": response.headers["etag"]})
        assert cached_response.status_code == 304, path
        assert cached_response.headers["cache-control"] == "no-cache", path


def test_health_endpoint_still_available(api_client: TestClient) -> None:
    response = api_client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "version": __version__}


def test_local_responses_have_desktop_security_headers(api_client: TestClient) -> None:
    response = api_client.get("/next/")

    assert response.headers["content-security-policy"] == EXPECTED_CSP
    assert response.headers["referrer-policy"] == "no-referrer"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"


def test_unexpected_host_header_is_rejected(api_client: TestClient) -> None:
    assert api_client.get("/health", headers={"host": "example.invalid"}).status_code == 400
