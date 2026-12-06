"""homr on a read-only install (Vercel): a writable copy in /tmp where homr can download its models."""

from pathlib import Path

from omr.service import homr_runtime


def fake_package(root: Path) -> Path:
    package = root / "site" / "homr"
    (package / "segmentation").mkdir(parents=True)
    (package / "__init__.py").write_text("")
    (package / "main.py").write_text("print('homr')")
    (package / "segmentation" / "config.py").write_text("x = 1")
    (package / "segmentation" / "segnet.onnx").write_bytes(b"0" * 10)
    return package


def test_writable_install_runs_in_place(tmp_path, monkeypatch):
    monkeypatch.delenv("PYTHONPATH", raising=False)
    package = fake_package(tmp_path)
    env = homr_runtime(package, tmp_path / "cache", writable=True)
    assert "PYTHONPATH" not in env
    assert not (tmp_path / "cache" / "homr").exists()


def test_read_only_install_gets_a_copy_without_models(tmp_path):
    package = fake_package(tmp_path)
    cache = tmp_path / "cache"
    env = homr_runtime(package, cache, writable=False)
    copy = cache / "homr"
    assert (copy / "main.py").read_text() == "print('homr')"
    assert (copy / "segmentation" / "config.py").exists()
    assert not (copy / "segmentation" / "segnet.onnx").exists()
    assert env["PYTHONPATH"].split(":")[0] == str(cache)


def test_copy_is_made_once(tmp_path):
    package = fake_package(tmp_path)
    cache = tmp_path / "cache"
    homr_runtime(package, cache, writable=False)
    (cache / "homr" / "downloaded.onnx").write_bytes(b"model")
    homr_runtime(package, cache, writable=False)
    assert (cache / "homr" / "downloaded.onnx").exists()


def test_models_are_prepared_when_pythonpath_is_already_set(tmp_path, monkeypatch):
    """Vercel sets PYTHONPATH itself; preparing homr must not mistake that for our copy (seen on Preview)."""
    import omr.service as service

    monkeypatch.setattr(service, "CACHE_ROOT", tmp_path / "cache")
    monkeypatch.setenv("PYTHONPATH", "/var/task")
    service._homr_env()
    assert (tmp_path / "cache" / ".models").exists()


def test_writable_install_keeps_the_existing_pythonpath(tmp_path, monkeypatch):
    monkeypatch.setenv("PYTHONPATH", "/var/task")
    package = fake_package(tmp_path)
    env = homr_runtime(package, tmp_path / "cache", writable=True)
    assert env["PYTHONPATH"] == "/var/task"
