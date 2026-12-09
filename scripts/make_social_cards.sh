#!/bin/bash
# Makes the per-page share cards images/social/<stem>.png (1200x630) from each page's painting.
# Usage: scripts/make_social_cards.sh [repo-root]   (needs ImageMagick 7 and the P052 fonts from gsfonts)
# The card titles and taglines below match PAGE_SOCIAL in scripts/build_docs_html.py.
set -e
cd "${1:-$(dirname "$0")/..}"
B=/usr/share/fonts/gsfonts/P052-Bold.otf; I=/usr/share/fonts/gsfonts/P052-Italic.otf; N=/usr/share/fonts/gsfonts/P052-Roman.otf
card() { # stem art title tagline
  stem=$1 art=$2 title=$3 tag=$4
  tmp=$(mktemp -d)
  # painting: fill 680x630 on the right
  magick "images/$art" -resize 680x630^ -gravity center -extent 680x630 "$tmp/art.png"
  # fade its left edge into the cream paper
  magick -size 630x200 "gradient:#fefaf0-#fefaf000" -rotate -90 "$tmp/fade.png"
  magick "$tmp/art.png" "$tmp/fade.png" -gravity west -compose over -composite "$tmp/artf.png"
  magick -size 1200x630 xc:'#fefaf0' "$tmp/artf.png" -gravity east -compose over -composite \
    \( -size 430x -gravity west -background none -fill '#265c3b' -font "$B" -pointsize 52 -interline-spacing 4 caption:"$title" \) -gravity northwest -geometry +60+130 -composite \
    \( -size 420x -gravity west -background none -fill '#2b2620' -font "$I" -pointsize 30 caption:"$tag" \) -gravity southwest -geometry +60+150 -composite \
    \( -background none -fill '#5f584b' -font "$N" -pointsize 22 label:"pineroot.net  ·  The Pineroot Network" \) -gravity southwest -geometry +60+80 -composite \
    -strip "images/social/$stem.png"
  rm -rf "$tmp"
}
card foundation heroes/charter-writing-desk-wide.webp "Charter and founding principles" "Five pillars, three rules and the right to fork."
card architecture heroes/network-signal-lanterns-wide.webp "System architecture" "Peer to peer on Holepunch, from one VPS and a home server."
card specifications heroes/fork-seedling-wide.webp "Protocol and capability specifications" "Keys, the charter ledger and eight capabilities."
card security-and-drills heroes/keys-kite-and-key-wide.webp "Security model and survival drills" "Built to outlive any host, founder or server."
card future-legacy-services heroes/mail-post-rider-wide.webp "Clearnet gatehouse and mail bridge" "you@pineroot.net with zero plaintext on disk."
card README heroes/fellowship-campfire-wide.webp "Documentation and roadmap" "Every document and what comes next."
card 404 decor/404-lost-in-the-pines.webp "Page not found" "This trail leads nowhere."
