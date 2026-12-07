.PHONY: pack dev rebuild-peaks

pack:
	mkdir -p dist
	cd extension && gnome-extensions pack --force --out-dir=../dist --extra-source=mixer-symbolic.svg --extra-source=fader-handle-symbolic.svg --extra-source=peaks

dev:
	./scripts/dev.sh

rebuild-peaks:
	$(CC) $(CPPFLAGS) $(CFLAGS) -O2 -Wall -Wextra native/peaks.c $(LDFLAGS) -lpulse -lm -o extension/peaks
