"""Package the supplemental build while retaining native payloads and file modes."""
from pathlib import Path
import copy
import hashlib
import json
import sys
import zipfile
import xml.etree.ElementTree as ET

root = Path(__file__).resolve().parent.parent
workbench = "--workbench" in sys.argv
arguments = [arg for arg in sys.argv[1:] if arg != "--workbench"]
base = Path(arguments[0]) if arguments else root.parent / "mcu-ai-debug-fix/mcu-ai-debug-0.1.6-openocd-fix.vsix"
extension = root / ("workbench-build/extension" if workbench else "custom-build/extension")
pkg = json.loads((extension / "package.json").read_text())
output = extension.parent / (f"{pkg['name']}-{pkg['version']}.vsix" if workbench else "mcu-ai-debug-unified-livewatch-20261203.vsix")
with zipfile.ZipFile(base) as original, zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as result:
    infos = {entry.filename: entry for entry in original.infolist()}
    for entry in original.infolist():
        if entry.filename.startswith("extension/"):
            continue
        data = original.read(entry)
        if entry.filename == "extension.vsixmanifest":
            document = ET.fromstring(data)
            ns = {"v": "http://schemas.microsoft.com/developer/vsx-schema/2011"}
            document.find("v:Metadata/v:Description", ns).text = pkg["description"]
            if workbench:
                document.find("v:Metadata/v:Identity", ns).attrib.update(Id=pkg["name"], Version=pkg["version"], Publisher=pkg["publisher"])
                document.find("v:Metadata/v:DisplayName", ns).text = pkg["displayName"]
                document.find("v:Metadata/v:Icon", ns).text = "extension/" + pkg["icon"]
                for asset in document.findall("v:Assets/v:Asset", ns):
                    if asset.get("Type") == "Microsoft.VisualStudio.Services.Icons.Default":
                        asset.set("Path", "extension/" + pkg["icon"])
                properties = document.find("v:Metadata/v:Properties", ns)
                for prop in list(properties):
                    if prop.get("Id", "").startswith("Microsoft.VisualStudio.Services.Links."):
                        properties.remove(prop)
            data = ET.tostring(document, encoding="utf-8", xml_declaration=True)
        result.writestr(copy.copy(entry), data)
    for file in sorted(extension.rglob("*")):
        if not file.is_file() or file.relative_to(extension).parts[0] == "test":
            continue
        name = "extension/" + file.relative_to(extension).as_posix()
        if name in infos:
            result.writestr(copy.copy(infos[name]), file.read_bytes())
        else:
            result.write(file, name, compress_type=zipfile.ZIP_DEFLATED)

with zipfile.ZipFile(output) as packaged, zipfile.ZipFile(base) as original:
    assert packaged.testzip() is None
    protected = [name for name in original.namelist() if name.startswith("extension/bin/") or name == "extension/dist/adapter.js"]
    for name in protected:
        assert packaged.read(name) == original.read(name), name
        assert packaged.getinfo(name).external_attr == original.getinfo(name).external_attr, name
    for name in ["format", "edit", "parser", "scanner", "string-intern"]:
        assert "extension/dist/impl/" + name + ".js" in packaged.namelist()
    assert not any(name.startswith("extension/test/") for name in packaged.namelist())
    assert len(pkg["contributes"]["views"]["mcu-ai-debug"]) == 2
    assert not any("saveSnapshot" in c["command"] or "toggleBatchEdit" in c["command"] for c in pkg["contributes"]["commands"])
    if workbench:
        assert pkg["publisher"] == "norlive666" and pkg["name"] == "mcu-ai-workbench"
        manifest = ET.fromstring(packaged.read("extension.vsixmanifest"))
        identity = manifest.find("{*}Metadata/{*}Identity")
        assert identity.get("Publisher") == pkg["publisher"] and identity.get("Id") == pkg["name"] and identity.get("Version") == pkg["version"]
        assert manifest.find("{*}Metadata/{*}DisplayName").text == pkg["displayName"]
        assert packaged.read("extension/" + pkg["icon"]).startswith(b"\x89PNG")
        assert b"Runzelee.mcu-ai-debug" not in packaged.read("extension/dist/extension.js")
print(json.dumps({"file": str(output), "sha256": hashlib.sha256(output.read_bytes()).hexdigest(), "protected_payloads_verified": len(protected)}, ensure_ascii=False))
