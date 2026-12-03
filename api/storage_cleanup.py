import asyncio

from aiohttp import web

from .. import storage_cleanup
from ._common import routes


def _bool(value) -> bool:
    return str(value or "").lower() in ("1", "true", "yes", "on")


def _error(error: Exception, status: int = 400) -> web.Response:
    if isinstance(error, RuntimeError) and "operation is running" in str(error):
        status = 409
    return web.json_response({"error": str(error)}, status=status)


@routes.get("/comfytv/storage/scan")
async def storage_scan(request: web.Request) -> web.Response:
    try:
        result = await asyncio.to_thread(
            storage_cleanup.scan_storage,
            refresh=_bool(request.query.get("refresh")),
        )
        return web.json_response(result)
    except Exception as error:
        return _error(error, 500)


@routes.get("/comfytv/storage/items")
async def storage_items(request: web.Request) -> web.Response:
    scan_id = str(request.query.get("scan_id") or "")
    category = str(request.query.get("category") or "")
    if not scan_id or not category:
        return web.json_response(
            {"error": "scan_id and category are required"}, status=400)
    try:
        offset = int(request.query.get("offset", "0"))
        limit = int(request.query.get("limit", "100"))
        result = await asyncio.to_thread(
            storage_cleanup.list_items, scan_id, category, offset, limit)
        return web.json_response(result)
    except (TypeError, ValueError) as error:
        return _error(error)
    except Exception as error:
        return _error(error, 500)


async def _body(request: web.Request) -> dict:
    data = await request.json()
    if not isinstance(data, dict):
        raise ValueError("JSON body must be an object")
    return data


@routes.post("/comfytv/storage/cleanup")
async def storage_clean(request: web.Request) -> web.Response:
    try:
        data = await _body(request)
        result = await asyncio.to_thread(
            storage_cleanup.cleanup_items,
            str(data.get("scan_id") or ""),
            str(data.get("category") or ""),
            item_ids=data.get("item_ids") if isinstance(data.get("item_ids"), list) else None,
            all_items=bool(data.get("all")),
        )
        return web.json_response(result)
    except (ValueError, RuntimeError) as error:
        return _error(error)
    except Exception as error:
        return _error(error, 500)


@routes.post("/comfytv/storage/restore")
async def storage_restore(request: web.Request) -> web.Response:
    try:
        data = await _body(request)
        item_ids = data.get("item_ids")
        if not isinstance(item_ids, list) or not item_ids:
            raise ValueError("item_ids is required")
        result = await asyncio.to_thread(
            storage_cleanup.restore_items,
            str(data.get("scan_id") or ""), item_ids)
        return web.json_response(result)
    except (ValueError, RuntimeError) as error:
        return _error(error)
    except Exception as error:
        return _error(error, 500)


@routes.post("/comfytv/storage/trash/purge")
async def storage_purge_trash(request: web.Request) -> web.Response:
    try:
        data = await _body(request)
        result = await asyncio.to_thread(
            storage_cleanup.purge_trash,
            str(data.get("scan_id") or ""),
            item_ids=data.get("item_ids") if isinstance(data.get("item_ids"), list) else None,
            all_items=bool(data.get("all")),
        )
        return web.json_response(result)
    except (ValueError, RuntimeError) as error:
        return _error(error)
    except Exception as error:
        return _error(error, 500)
