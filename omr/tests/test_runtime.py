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


def test_writable_install_runs_in_place_with_this_processs_import_path(tmp_path, monkeypatch):
    """The child must find the packages this process found (Vercel adds /tmp/_vc_deps to sys.path at runtime)."""
    import sys

    monkeypatch.setattr(sys, "path", ["", "/tmp/_vc_deps/lib/python3.12/site-packages", "/var/task"])
    package = fake_package(tmp_path)
    env = homr_runtime(package, tmp_path / "cache", writable=True)
    assert env["PYTHONPATH"].split(":") == ["/tmp/_vc_deps/lib/python3.12/site-packages", "/var/task"]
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


def bundled_models(root: Path) -> Path:
    models = root / "models"
    (models / "segmentation").mkdir(parents=True)
    (models / "transformer").mkdir(parents=True)
    (models / "segmentation" / "segnet_1.onnx").write_bytes(b"seg")
    (models / "transformer" / "encoder_1.onnx").write_bytes(b"enc")
    return models


def test_bundled_models_are_linked_where_homr_looks(tmp_path):
    from omr.service import link_bundled_models

    package = fake_package(tmp_path)
    (package / "transformer").mkdir()
    linked = link_bundled_models(bundled_models(tmp_path), package)
    assert (package / "segmentation" / "segnet_1.onnx").read_bytes() == b"seg"
    assert (package / "transformer" / "encoder_1.onnx").is_symlink()
    assert linked == 2


def test_existing_models_are_left_alone_and_missing_bundle_is_fine(tmp_path):
    from omr.service import link_bundled_models

    package = fake_package(tmp_path)
    (package / "segmentation" / "segnet_1.onnx").write_bytes(b"own")
    models = bundled_models(tmp_path)
    (package / "transformer").mkdir()
    assert link_bundled_models(models, package) == 1
    assert (package / "segmentation" / "segnet_1.onnx").read_bytes() == b"own"
    assert link_bundled_models(tmp_path / "nothing-here", package) == 0
