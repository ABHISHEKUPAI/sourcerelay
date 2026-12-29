"""
Zero-network unit tests for "Bring Your Own Supplier" import, business card
OCR extraction (`POST /api/suppliers/parse-business-card`), and `discovery_channel`
serialization on `SupplierRead`.
"""

from datetime import datetime, timezone
import io
from types import SimpleNamespace
import uuid

from fastapi.testclient import TestClient
from PIL import Image
import pytest

from app.api import artifacts as artifacts_api
from app.main import app
from app.sarvam.vision_extract import DocumentExtractionResult
from app.schemas.sourcing import SupplierCreate, SupplierRead


def _make_png_bytes() -> bytes:
    buf = io.BytesIO()
    img = Image.new("RGB", (80, 40), color=(255, 255, 255))
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_parse_business_card_endpoint_extracts_fields_and_infers_language(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def _fake_extract(file_bytes: bytes, filename: str, language: str = "en-IN"):
        assert len(file_bytes) > 0
        assert filename == "bharat_tex_card.png"
        return DocumentExtractionResult(
            job_id="job-card-1",
            document_name=filename,
            status="completed",
            extracted_fields={
                "name": "Sri Sakthi Knitwear Pvt. Ltd.",
                "city": "Tiruppur",
                "state": "Tamil Nadu",
                "website_or_email": "https://srisakthiknits.in",
                "claimed_capabilities": "220-260 GSM Combed Cotton Tees & Hoodies",
                "gstin": "33AAACS1234F1Z5",
            },
            evidence_refs={},
        )

    monkeypatch.setattr(artifacts_api, "extract_business_card_from_image", _fake_extract)

    client = TestClient(app)
    resp = client.post(
        "/api/suppliers/parse-business-card",
        files={"file": ("bharat_tex_card.png", _make_png_bytes(), "image/png")},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["name"] == "Sri Sakthi Knitwear Pvt. Ltd."
    assert data["city"] == "Tiruppur"
    assert data["state"] == "Tamil Nadu"
    assert data["website_or_email"] == "https://srisakthiknits.in"
    assert data["claimed_capabilities"] == "220-260 GSM Combed Cotton Tees & Hoodies"
    assert data["preferred_language"] == "ta-IN"
    assert data["gstin"] == "33AAACS1234F1Z5"


def test_parse_business_card_rejects_non_image_upload() -> None:
    client = TestClient(app)
    resp = client.post(
        "/api/suppliers/parse-business-card",
        files={"file": ("not_a_card.pdf", b"%PDF-1.4 dummy", "application/pdf")},
    )
    assert resp.status_code == 400


def test_supplier_create_and_read_preserve_discovery_channel_and_url() -> None:
    payload = SupplierCreate(
        name="Gujarat Packaging Mills",
        cluster="Surat, Gujarat",
        supplier_type="direct_manufacturer",
        preferred_language="gu-IN",
        discovery_channel="IndiaMART",
        source_url="https://www.indiamart.com/gujarat-packaging-mills/",
    )
    assert payload.discovery_channel == "IndiaMART"
    assert payload.source_url == "https://www.indiamart.com/gujarat-packaging-mills/"

    now = datetime.now(timezone.utc)
    orm_like = SimpleNamespace(
        id=uuid.uuid4(),
        project_id=uuid.uuid4(),
        slug="gujarat-packaging-mills-123456",
        name=payload.name,
        cluster=payload.cluster,
        supplier_type=payload.supplier_type,
        discovery_channel="IndiaMART",
        source_url="https://www.indiamart.com/gujarat-packaging-mills/",
        languages=["gu-IN", "en-IN"],
        specialties=["Corrugated Mailer Boxes"],
        stated_moq=500,
        demo_disclaimer="Imported supplier (IndiaMART)",
        verification_badges=[],
        profile_metadata={
            "source_type": "buyer_added",
            "discovery_channel": "IndiaMART",
            "source_url": "https://www.indiamart.com/gujarat-packaging-mills/",
            "preferred_language": "gu-IN",
        },
        credibility_profile={},
        created_at=now,
    )
    read = SupplierRead.model_validate(orm_like)
    assert read.discovery_channel == "IndiaMART"
    assert read.source_url == "https://www.indiamart.com/gujarat-packaging-mills/"
    assert read.preferred_language == "gu-IN"
