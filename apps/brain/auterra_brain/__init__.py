"""AUTERRA Corporate Brain — reference domain/runtime package.

This package implements the implementation-ready baseline for Brain API, durable
runs, scoped memory/RAG, allowlisted tools and approvals, scheduler and a
fail-closed inference boundary. It is intentionally transport-neutral in the
domain modules; FastAPI is a thin adapter in ``api.py``.
"""

__version__ = "0.1.0"
