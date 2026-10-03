#!/bin/sh
# Packt die Mod als FS25_WirtschaftBridge.zip (Dateien direkt im ZIP-Root, wie LS25 es erwartet)
set -e
cd "$(dirname "$0")/../FS25_WirtschaftBridge"
rm -f ../FS25_WirtschaftBridge.zip
zip -qr ../FS25_WirtschaftBridge.zip modDesc.xml icon_wirtschaftBridge.dds scripts
echo "Erstellt: $(cd .. && pwd)/FS25_WirtschaftBridge.zip"
