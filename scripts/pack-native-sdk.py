"""Prepare the private Linux, macOS and iOS test archive from Discord's official C++ ZIP."""

import argparse
import hashlib
from pathlib import Path
import tarfile
from tempfile import TemporaryDirectory
from zipfile import ZipFile


ZIP_SHA256 = '5a42c7b0f8b192ad7ddc470c3fae4d206f12c726c1e4012cab2eb56836f02306'
ROOT = 'discord_social_sdk/'
FRAMEWORK = 'lib/release/discord_partner_sdk.xcframework/'
FILES = {
    'License-Notices.txt', 'include/cdiscord.h', 'include/discordpp.h',
    'lib/release/libdiscord_partner_sdk.so', 'lib/release/libdiscord_partner_sdk.dylib',
}


def pack(source, destination):
    if destination.suffix != '.tar' or destination.resolve() == source.resolve():
        raise ValueError('Escolha um arquivo .tar de saída diferente do ZIP oficial.')
    with source.open('rb') as original:
        if hashlib.file_digest(original, 'sha256').hexdigest() != ZIP_SHA256:
            raise ValueError('A origem não é o ZIP C++ verificado do Social SDK 1.11.24259.')
        original.seek(0)
        with ZipFile(original) as sdk, TemporaryDirectory(dir=destination.parent) as directory:
            archive = Path(directory) / 'sdk.tar'
            # USTAR, chaves ordenadas e metadados fixos: o mesmo ZIP gera o mesmo SHA em cada SO.
            with tarfile.open(archive, 'w', format=tarfile.USTAR_FORMAT) as out:
                for entry in sorted(sdk.infolist(), key=lambda item: item.filename):
                    name = entry.filename.removeprefix(ROOT)
                    if entry.is_dir() or not (name in FILES or name.startswith(FRAMEWORK)):
                        continue
                    member = tarfile.TarInfo(name)
                    member.size = entry.file_size
                    member.mode = 0o755 if name.endswith(('.dylib', '.so', '/discord_partner_sdk')) else 0o644
                    with sdk.open(entry) as contents:
                        out.addfile(member, contents)
            with archive.open('rb') as output:
                digest = hashlib.file_digest(output, 'sha256').hexdigest()
            archive.replace(destination)
    return digest


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='DiscordSocialSdk-1.11.24259.zip, do portal oficial')
    parser.add_argument('destination', type=Path, help='Arquivo .tar privado, fora do repositório')
    args = parser.parse_args()
    try:
        print(f'{pack(args.source, args.destination)}  {args.destination.name}')
    except (OSError, ValueError) as error:
        parser.exit(1, f'{error}\n')
