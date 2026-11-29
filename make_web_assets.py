"""把 index.html / app.js 打包成 ESP32 固件能直接 #include 的头文件 web_assets.h。

没见过你那边实际的 make_web_assets.py 和 Web 服务器怎么引用这个头文件的代码，这版是按
ESP32 Arduino 最常见的写法猜的：用 R"rawliteral(...)rawliteral" 原始字符串字面量存 HTML/JS
文本（PROGMEM，不占 RAM），导出 INDEX_HTML / APP_JS 两个 const char*，外加对应的
_LEN 常量。如果你现有的服务器代码引用的变量名不一样，要么改这里的变量名，要么改服务器
那边的引用，内容本身（两个文件的字节）是对的，只是外壳格式可能要对一下。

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
        if f")({DELIM}" in content.replace(" ", ""):
            raise ValueError(f"{filename} 里含有和原始字符串定界符冲突的内容，换个 DELIM 再跑")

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
