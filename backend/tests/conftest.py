import os
import shutil
import tempfile

_TMP = tempfile.mkdtemp(prefix="omnivoice-studio-tests-")
os.environ["MOCK"] = "1"
os.environ["PROMPT_DIR"] = os.path.join(_TMP, "prompts")
os.environ.pop("API_KEY", None)


def pytest_sessionfinish(session, exitstatus):  # noqa: ANN001, ARG001
    shutil.rmtree(_TMP, ignore_errors=True)
