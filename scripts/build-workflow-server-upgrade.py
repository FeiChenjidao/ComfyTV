"""Build a program-only server upgrade without deployment config, data or runtime."""
from pathlib import Path
import hashlib
import json
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'tools/team-package-registry'
version = json.loads((SOURCE / 'package.json').read_text(encoding='utf-8'))['version']
output = ROOT / f'dist/team-package-registry-{version}-comfy-email-upgrade.zip'
files = [SOURCE / name for name in ('server.mjs', 'workflow-space.mjs', 'workflow-bundle.mjs', 'comfy-identity.mjs',
    'publish.mjs', 'package.json', 'README.md', 'WORKFLOW-SPACE.md', 'BUILD.txt', 'UPGRADE-COMFY-EMAIL.md')]
files += sorted(path for path in (SOURCE / 'public').rglob('*') if path.is_file())
output.parent.mkdir(exist_ok=True)
with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
    for path in files:
        if not path.is_file() or path.is_symlink() or not path.resolve().is_relative_to(SOURCE.resolve()):
            raise ValueError('Missing or redirected server source')
        archive.write(path, path.relative_to(SOURCE).as_posix())
with output.open('rb') as stream:
    sha = hashlib.file_digest(stream, 'sha256').hexdigest()
output.with_suffix('.sha256.txt').write_text(f'{sha}  {output.name}\n', encoding='utf-8')
print(json.dumps(dict(file=str(output), version=version, files=len(files), size=output.stat().st_size, sha256=sha)))
