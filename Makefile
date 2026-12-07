.PHONY: pack dev

pack:
	mkdir -p dist
	cd extension && gnome-extensions pack --force --out-dir=../dist --extra-source=meters.js --extra-source=mixer-symbolic.svg --extra-source=fader-handle-symbolic.svg --extra-source=../COPYING

dev:
	./scripts/dev.sh
