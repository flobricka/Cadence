"""Fernet encryption-at-rest for integration credentials."""

from cryptography.fernet import Fernet, InvalidToken

from app.config import get_settings


class CryptoError(Exception):
    """Raised when encryption or decryption fails."""


def _fernet() -> Fernet:
    key = get_settings().fernet_key.encode("utf-8")
    try:
        return Fernet(key)
    except (ValueError, TypeError) as exc:
        raise CryptoError("Invalid FERNET_KEY; generate with Fernet.generate_key()") from exc


def encrypt_bytes(plaintext: bytes) -> bytes:
    return _fernet().encrypt(plaintext)


def decrypt_bytes(ciphertext: bytes) -> bytes:
    try:
        return _fernet().decrypt(ciphertext)
    except InvalidToken as exc:
        raise CryptoError("Unable to decrypt payload") from exc


def encrypt_text(plaintext: str) -> str:
    return encrypt_bytes(plaintext.encode("utf-8")).decode("utf-8")


def decrypt_text(ciphertext: str) -> str:
    return decrypt_bytes(ciphertext.encode("utf-8")).decode("utf-8")
