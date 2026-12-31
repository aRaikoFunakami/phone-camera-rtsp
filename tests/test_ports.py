"""概要: 本番の compose.yml が、意図したポートだけを開いているかを確かめる。

「Mac の中だけ」のポートを誤って同じネットワークへ開くと、映像や文字がほかの機器から見えてしまう。
標準入力で docker compose config --format json の結果を受け取る。コンテナは動かさない。
"""

import json
import sys
import unittest

CONFIG = json.load(sys.stdin)


def published(service):
    """{ポート番号: 待ち受けるアドレス} を返す。アドレスが None なら、同じネットワークの機器からつながる。"""
    ports = CONFIG["services"][service].get("ports", [])
    return {int(port["published"]): port.get("host_ip") for port in ports}


class PortsTest(unittest.TestCase):
    def test_only_expected_ports_are_open(self):
        only_mac = "127.0.0.1"
        self.assertEqual(published("mediamtx"), {8889: None, 8189: None, 8654: only_mac})
        self.assertEqual(published("camera"), {8890: None, 8891: None, 8892: only_mac})
        self.assertEqual(published("ocr"), {8080: only_mac})


if __name__ == "__main__":
    unittest.main()
