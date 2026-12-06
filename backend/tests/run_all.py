#!/usr/bin/env python3
"""Roda todos os testes. Sem dependências: `python3 tests/run_all.py`.

Cada teste é um script independente que sai com 0 (passou) ou 1 (falhou), então
não precisa de pytest — o que importa aqui é a regra de negócio de dinheiro,
datas e recorrência, e nada disso exige framework.
"""
import subprocess
import sys
from pathlib import Path

TESTS = sorted(Path(__file__).parent.glob("test_*.py"))


def main() -> int:
    failed = []
    for test in TESTS:
        print(f"\n{'=' * 70}\n  {test.name}\n{'=' * 70}")
        result = subprocess.run([sys.executable, test.name], cwd=test.parent)
        if result.returncode != 0:
            failed.append(test.name)

    print(f"\n{'=' * 70}")
    if failed:
        print(f"❌ {len(failed)} de {len(TESTS)} arquivos falharam: {', '.join(failed)}")
        return 1
    print(f"✅ {len(TESTS)} arquivos de teste, todos passaram")
    return 0


sys.exit(main())
