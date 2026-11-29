"""把 index.html / app.js 打包成 ESP32 固件能直接 #include 的头文件 web_assets.h。

用法：
    python make_web_assets.py
输出：
    web_assets.h（和 index.html/app.js 放在同一目录）
"""
import os

SRC_FILES = {
    "INDEX_HTML": "index.html",
    "APP_JS": "app.js",
}
OUT_FILE = "web_assets.h"
DELIM = "rawliteral"


def main():
    parts = [
        "// 自动生成，不要手改——改 index.html/app.js 之后重新跑 make_web_assets.py 覆盖它。\n",
        "#pragma once\n\n",
    ]

    for var_name, filename in SRC_FILES.items():
        with open(filename, encoding="utf-8") as f:
            content = f.read()
        if f'){DELIM}"' in content:
            raise ValueError(f"{filename} 里含有原始字符串结束标记 )\"{DELIM}\"，换个 DELIM 再跑")

        parts.append(f"// ---- {filename} ----\n")
        parts.append(f'static const char {var_name}[] PROGMEM = R"{DELIM}(\n')
        parts.append(content)
        parts.append(f'\n){DELIM}";\n')
        parts.append(f"static const size_t {var_name}_LEN = sizeof({var_name}) - 1;\n\n")

    with open(OUT_FILE, "w", encoding="utf-8") as f:
        f.writelines(parts)

    total = sum(os.path.getsize(f) for f in SRC_FILES.values())
    print(f"写入 {OUT_FILE}，原始内容共 {total} 字节")
    for var_name in SRC_FILES:
        print(f"  {var_name} / {var_name}_LEN")


if __name__ == "__main__":
    main()