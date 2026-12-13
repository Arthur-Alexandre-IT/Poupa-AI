"""Criptografia das chaves de IA: ida e volta, legado em texto puro e chave errada.

Roda: python3 test_crypto.py
"""
import importlib.util
import sys
from pathlib import Path

from cryptography.fernet import Fernet

from _stubs import Checker

_path = Path(__file__).resolve().parent.parent / "app" / "crypto.py"
_spec = importlib.util.spec_from_file_location("crypto_under_test", _path)
crypto = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(crypto)

check = Checker("criptografia de chaves")
key = Fernet.generate_key().decode()
other = Fernet.generate_key().decode()
secret = "sk-ant-api03-FAKE-1234567890abcd"

enc = crypto.encrypt_secret(secret, key)
check("valor salvo tem prefixo enc:v1:", enc.startswith("enc:v1:"), True)
check("valor salvo não contém a chave", secret in enc, False)
check("ida e volta", crypto.decrypt_secret(enc, key), secret)
check("criptografar de novo é idempotente", crypto.encrypt_secret(enc, key), enc)
check("dois encrypts geram tokens diferentes (IV aleatório)",
      crypto.encrypt_secret(secret, key) != enc, True)
check("legado sem prefixo volta como está", crypto.decrypt_secret("AIzaLEGADO", key), "AIzaLEGADO")
check("is_encrypted reconhece legado", crypto.is_encrypted("AIzaLEGADO"), False)

try:
    crypto.decrypt_secret(enc, other)
    check("chave mestra errada levanta erro", False, True)
except crypto.SecretDecryptError as e:
    check("chave mestra errada levanta erro", True, True)
    check("mensagem de erro não vaza o segredo", secret in str(e) or enc in str(e), False)

try:
    crypto.encrypt_secret(secret, "nao-e-uma-chave-fernet")
    check("chave mestra malformada levanta erro claro", False, True)
except crypto.SecretDecryptError:
    check("chave mestra malformada levanta erro claro", True, True)

sys.exit(check.report())
