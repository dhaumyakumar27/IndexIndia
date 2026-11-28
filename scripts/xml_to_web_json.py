#!/usr/bin/env python3
"""Convert cleaned XML master files in ~/founder_os into compact web JSONs under data/."""

import json
import os
import re
import xml.etree.ElementTree as ET
from collections import defaultdict
from pathlib import Path

WEB_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = WEB_ROOT / "data"
FOUNDER_OS_DIR = Path(os.environ.get("FOUNDER_OS_DIR", str(Path.home() / "founder_os")))


def pick_xml_path(lite_rel: str, fallback_rel: str) -> Path:
    lite = FOUNDER_OS_DIR / lite_rel
    if lite.exists():
        return lite
    fb = FOUNDER_OS_DIR / fallback_rel
    if fb.exists():
        return fb
    raise FileNotFoundError(f"Missing XML source: tried {lite} and {fb}")


def collapse_ws(text: str | None) -> str:
    return re.sub(r"\s+", " ", text or "").strip()


def clean_multiline(text: str | None) -> str:
    if not text:
        return ""
    lines = [re.sub(r"\s+", " ", ln).strip() for ln in text.splitlines()]
    # Join single soft-wrapped lines while preserving blank-line paragraph breaks
    out_paras: list[str] = []
    buf: list[str] = []
    for ln in lines:
        if not ln:
            if buf:
                out_paras.append(" ".join(buf))
                buf = []
        else:
            buf.append(ln)
    if buf:
        out_paras.append(" ".join(buf))
    return "\n\n".join(out_paras)


def build_entities_json(entity_xml_path: Path) -> tuple[dict, list[dict]]:
    root = ET.parse(entity_xml_path).getroot()

    master_names: dict[str, str] = {}
    for entry in root.findall("./master_directory/entry"):
        eid = (entry.attrib.get("id") or "").strip()
        if eid:
            master_names[eid] = collapse_ws(entry.attrib.get("name"))

    entities_out: dict[str, dict] = {}
    selector_entities: list[dict] = []

    for ent in root.findall("./entities/entity"):
        eid = (ent.attrib.get("id") or "").strip()
        num = int(ent.attrib.get("number") or "0")
        title = collapse_ws(ent.attrib.get("title"))
        pdf_pages = (ent.attrib.get("pdf_pages") or "").strip()
        master_name = master_names.get(eid, title)

        dossiers_out: list[dict] = []
        for dos in ent.findall("./dossier"):
            ch1_params = []
            ch1 = dos.find("./chapter1_statutory_framework")
            if ch1 is not None:
                for p in ch1.findall("./parameter"):
                    ch1_params.append({
                        "name": collapse_ws(p.attrib.get("name")),
                        "value": clean_multiline(p.text),
                    })

            ch2_steps = []
            ch2 = dos.find("./chapter2_incorporation_protocol")
            if ch2 is not None:
                for st in ch2.findall("./step"):
                    ch2_steps.append({
                        "step": (st.attrib.get("number") or "").strip(),
                        "title": collapse_ws(st.attrib.get("title")),
                        "detail": clean_multiline(st.text),
                    })

            ch3_out = {"official_guides": [], "video_guides": [], "external_guides": []}
            ch3 = dos.find("./chapter3_resources")
            if ch3 is not None:
                for bucket in ("official_guides", "video_guides", "external_guides"):
                    b_el = ch3.find(f"./{bucket}")
                    if b_el is None:
                        continue
                    for res in b_el.findall("./resource"):
                        ch3_out[bucket].append({
                            "title": collapse_ws(res.attrib.get("title")),
                            "url": (res.attrib.get("url") or "").strip(),
                            "note": clean_multiline(res.text),
                        })

            dossiers_out.append({
                "name": collapse_ws(dos.attrib.get("name") or "Main"),
                "chapter1_statutory_framework": ch1_params,
                "chapter2_incorporation_protocol": ch2_steps,
                "chapter3_resources": ch3_out,
            })

        entities_out[eid] = {
            "id": eid,
            "number": num,
            "title": title,
            "master_name": master_name,
            "pdf_pages": pdf_pages,
            "dossiers": dossiers_out,
        }

        summary_statute = ""
        summary_cost = ""
        if dossiers_out and dossiers_out[0]["chapter1_statutory_framework"]:
            for p in dossiers_out[0]["chapter1_statutory_framework"]:
                pn = p["name"].upper()
                if "GOVERNING STATUTE" in pn and not summary_statute:
                    summary_statute = p["value"][:180]
                elif "SETUP COST" in pn and not summary_cost:
                    summary_cost = p["value"][:160]

        selector_entities.append({
            "id": eid,
            "title": master_name,
            "statute": summary_statute,
            "cost_timeline": summary_cost,
        })

    blueprint_modules: dict[str, dict] = {}
    bp_root = root.find("./master_matrix_blueprint")
    if bp_root is not None:
        for part in bp_root.findall("./part"):
            part_id = (part.attrib.get("id") or "").strip()
            part_title = collapse_ws(part.attrib.get("title"))
            for mod in part.findall("./module"):
                mnum = (mod.attrib.get("number") or "").strip().zfill(2)
                blueprint_modules[mnum] = {
                    "number": mnum,
                    "title": collapse_ws(mod.attrib.get("title")),
                    "part_id": part_id,
                    "part_title": part_title,
                    "content": clean_multiline(mod.text),
                }

    payload = {
        "source": entity_xml_path.name,
        "total_entities": len(entities_out),
        "entities": entities_out,
        "blueprint_modules": blueprint_modules,
    }
    return payload, selector_entities


def build_states_json(state_xml_path: Path) -> tuple[dict, list[dict]]:
    root = ET.parse(state_xml_path).getroot()
    states_out: dict[str, dict] = {}
    selector_states: list[dict] = []

    for st in root.findall("./states/state"):
        sid = (st.attrib.get("id") or "").strip()
        num = int(st.attrib.get("number") or "0")
        name = collapse_ws(st.attrib.get("name"))
        classification = collapse_ws(st.attrib.get("classification"))
        gateway = collapse_ws(st.attrib.get("single_window_gateway"))
        capital = collapse_ws(st.attrib.get("capital"))
        high_court = collapse_ws(st.attrib.get("high_court"))
        title = collapse_ws(st.attrib.get("title"))
        pdf_pages = (st.attrib.get("pdf_pages") or "").strip()

        chapters_out: dict[str, dict] = {}
        for ch in st.findall("./chapter"):
            cnum = (ch.attrib.get("number") or "").strip()
            ctitle = collapse_ws(ch.attrib.get("title"))
            blocks = []
            for blk in ch:
                if blk.tag == "raw_text":
                    continue
                txt = collapse_ws(blk.text)
                if txt:
                    blocks.append({"type": blk.tag, "text": txt})
            chapters_out[cnum] = {
                "number": cnum,
                "title": ctitle,
                "blocks": blocks,
            }

        states_out[sid] = {
            "id": sid,
            "number": num,
            "name": name,
            "classification": classification,
            "single_window_gateway": gateway,
            "capital": capital,
            "high_court": high_court,
            "title": title,
            "pdf_pages": pdf_pages,
            "chapters": chapters_out,
        }
        selector_states.append({
            "id": sid,
            "name": name,
            "classification": classification,
            "capital": capital,
            "single_window_gateway": gateway,
        })

    return states_out, selector_states


def build_sectors_json(nic_xml_path: Path) -> tuple[dict, list[dict]]:
    root = ET.parse(nic_xml_path).getroot()
    sectors_out: dict[str, dict] = {}
    division_groups: dict[tuple[str, str], list[str]] = defaultdict(list)

    for row in root.findall(".//row"):
        code = (row.attrib.get("subclass") or "").strip()
        if not code:
            continue
        sec = (row.attrib.get("section") or "").strip()
        div = (row.attrib.get("division") or "").strip()
        grp = (row.attrib.get("group") or "").strip()
        cls = (row.attrib.get("class") or "").strip()
        desc = collapse_ws(row.attrib.get("description"))

        sectors_out[code] = {
            "nic_6digit": code,
            "section": sec,
            "division": div,
            "group": grp,
            "class": cls,
            "description": desc,
        }
        if len(division_groups[(sec, div)]) < 4:
            division_groups[(sec, div)].append(desc)

    selector_divisions = [
        {
            "section": sec,
            "division": div,
            "examples": examples,
        }
        for (sec, div), examples in sorted(division_groups.items())
    ]

    return sectors_out, selector_divisions


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    entity_xml = pick_xml_path("ai_lite_xml/entity_db_34_lite.xml", "01_entity_db/entity_db_34.xml")
    state_xml = pick_xml_path("ai_lite_xml/state_db_36_lite.xml", "02_state_db/state_db_36.xml")
    nic_xml = pick_xml_path("ai_lite_xml/nic_2025_1887_lite.xml", "03_sector_db/nic_2025_clean_1887.xml")

    entities_payload, selector_entities = build_entities_json(entity_xml)
    states_payload, selector_states = build_states_json(state_xml)
    sectors_payload, selector_divisions = build_sectors_json(nic_xml)

    selector_payload = {
        "entities": selector_entities,
        "states": selector_states,
        "nic_divisions": selector_divisions,
        "total_nic_codes": len(sectors_payload),
    }

    outputs = [
        ("entities.json", entities_payload),
        ("states.json", states_payload),
        ("sectors_nic2025.json", sectors_payload),
        ("selector_index.json", selector_payload),
    ]

    for fname, obj in outputs:
        out_path = DATA_DIR / fname
        out_path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"WROTE {out_path} | {out_path.stat().st_size:,} bytes")

    assert len(entities_payload["entities"]) == 34, len(entities_payload["entities"])
    assert len(entities_payload["blueprint_modules"]) == 16, len(entities_payload["blueprint_modules"])
    assert len(states_payload) == 36, len(states_payload)
    assert len(sectors_payload) == 1887, len(sectors_payload)
    print(
        f"VERIFIED COUNTS: entities={len(entities_payload['entities'])}, "
        f"blueprint_modules={len(entities_payload['blueprint_modules'])}, "
        f"states={len(states_payload)}, nic_2025={len(sectors_payload)}, "
        f"nic_divisions={len(selector_divisions)}"
    )


if __name__ == "__main__":
    main()
