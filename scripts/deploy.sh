#!/usr/bin/env bash
# Publica el juego en GitHub Pages: compila y sube la carpeta dist/ a la rama
# `gh-pages` del remoto `origin`. Uso: npm run deploy
set -euo pipefail
cd "$(dirname "$0")/.."

REMOTO="$(git remote get-url origin)"
VERSION="$(git rev-parse --short HEAD)"

npm run build
touch dist/.nojekyll # que Pages sirva los archivos tal cual, sin pasar por Jekyll

# dist/ se sube como un repositorio efímero de un solo commit: la rama
# gh-pages no guarda historial de compilados.
cd dist
rm -rf .git
git init -q
git checkout -q -b gh-pages
git add -A
git -c user.name="$(git -C .. config user.name)" -c user.email="$(git -C .. config user.email)" \
  commit -q -m "Publicación de $VERSION"
git push -f -q "$REMOTO" gh-pages
rm -rf .git
echo "Publicado $VERSION en la rama gh-pages."
