"""Provider connectors. Adding a vendor = one class here + an entry in REGISTRY.

push      any device / gateway / phone POSTs JSON (or the OsmAnd query string used by the Traccar Client and GPSLogger
          apps) to a secret URL — works with any tracker that can call a web hook.
traccar   a Traccar server (open source): it speaks 200+ GPS tracker protocols (Teltonika, Queclink, Concox, Coban,
          Ruptela, Meitrack…), so ordinary trackers on any machine, pickup or truck report through it.
john_deere  John Deere Operations Center (OAuth 2.0): machines and their location history.
trimble   Trimble Agriculture (OAuth 2.0, Trimble Identity) — endpoints configurable, see REST mapping.
rest      any other fleet / telematics REST API (CNH AFS Connect, AGCO, Claas, Teltonika FOTA web, Wialon, …):
          URLs + JSON keys configured on the connection, API key or OAuth bearer token.
files     CSV / GPX tracks uploaded by hand (offline loggers, exports from other systems).
"""

from __future__ import annotations

import csv
import io
import time
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlencode
from xml.etree import ElementTree as ET

import httpx

from app.services.fleet.base import (
    SPEED,
    AuthRequired,
    Connector,
    ConnectorError,
    DeviceInfo,
    Position,
    fbool,
    first,
    fnum,
    from_mapping,
    parse_ts,
)

TIMEOUT = httpx.Timeout(30.0, connect=10.0)


def _iso(d: datetime) -> str:
    return d.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _get(obj: Any, path: str | None) -> Any:
    """Dotted path into JSON ("data.items", "point.lat"); empty path = the object itself."""
    if not path:
        return obj
    for part in path.split("."):
        if isinstance(obj, list):
            try:
                obj = obj[int(part)]
            except (ValueError, IndexError):
                return None
        elif isinstance(obj, dict):
            obj = obj.get(part)
        else:
            return None
    return obj


# ------------------------------------------------------------------ push
class PushConnector(Connector):
    provider = "push"
    label = "GPS trackers & phones (HTTP push)"
    kind = "push"
    description = "Any tracker, gateway or phone app that can send HTTP: JSON to the ingest URL, or the OsmAnd protocol (Traccar Client, GPSLogger). New devices appear automatically."
    fields = [("speed_unit", "Speed unit sent by the devices (kmh, kn, mps, mph)", False, False, "kmh")]

    def parse(self, payload: Any) -> list[Position]:
        unit = (self.config.get("speed_unit") or "kmh").lower()
        items = payload.get("positions") if isinstance(payload, dict) and isinstance(payload.get("positions"), list) else payload
        if isinstance(items, dict) and items.get("type") == "FeatureCollection":
            items = items.get("features") or []
        if isinstance(items, dict):
            items = [items]
        out = []
        dev = payload.get("device_id") if isinstance(payload, dict) else None
        for it in items or []:
            if isinstance(it, dict) and it.get("type") == "Feature":
                g = it.get("geometry") or {}
                props = dict(it.get("properties") or {})
                if g.get("type") == "Point":
                    props.setdefault("lon", g["coordinates"][0])
                    props.setdefault("lat", g["coordinates"][1])
                it = props
            p = from_mapping(it, default_id=dev, speed_unit=unit) if isinstance(it, dict) else None
            if p and p.valid():
                out.append(p)
        return out

    @staticmethod
    def parse_osmand(q: dict) -> Position | None:
        """OsmAnd / Traccar Client: ?id=&lat=&lon=&timestamp=&speed=(knots)&bearing=&altitude=&batt=  (or `location=lat,lon`)."""
        q = {k: v for k, v in q.items()}
        if "location" in q and "lat" not in q:
            try:
                q["lat"], q["lon"] = q["location"].split(",")[:2]
            except ValueError:
                return None
        sp = fnum(q.get("speed"))
        p = from_mapping(
            {
                "id": q.get("id") or q.get("deviceid"),
                "lat": q.get("lat"),
                "lon": q.get("lon"),
                "timestamp": q.get("timestamp"),
                "speed_kmh": sp * SPEED["kn"] if sp is not None else None,
                "bearing": q.get("bearing") or q.get("heading"),
                "altitude": q.get("altitude"),
                "ignition": q.get("ignition"),
                "fuel": q.get("fuel"),
            }
        )
        if p and fnum(q.get("batt")) is not None:
            p.extra["batteryLevel"] = fnum(q.get("batt"))
        return p if p and p.valid() else None


# ------------------------------------------------------------------ Traccar
class TraccarConnector(Connector):
    provider = "traccar"
    label = "Traccar server (any GPS tracker)"
    kind = "pull"
    description = "Pull devices and positions from a Traccar server — it decodes 200+ tracker protocols (Teltonika, Queclink, Concox…)."
    fields = [
        ("url", "Server URL", False, True, "https://gps.example.com"),
        ("email", "User e-mail", False, False, ""),
        ("password", "Password", True, False, ""),
        ("token", "API token (instead of e-mail/password)", True, False, ""),
    ]

    def _client(self) -> httpx.Client:
        url = (self.config.get("url") or "").rstrip("/")
        if not url.startswith(("http://", "https://")):
            raise ConnectorError("Set the Traccar server URL (http(s)://…)")
        headers = {"Accept": "application/json"}
        auth = None
        if self.secrets.get("token"):
            headers["Authorization"] = f"Bearer {self.secrets['token']}"
        elif self.config.get("email") and self.secrets.get("password"):
            auth = (self.config["email"], self.secrets["password"])
        else:
            raise ConnectorError("Add an API token or e-mail and password")
        return httpx.Client(base_url=url, headers=headers, auth=auth, timeout=TIMEOUT, transport=_TRANSPORT.get("traccar"))

    def _json(self, path: str, params: dict | None = None) -> Any:
        try:
            with self._client() as c:
                r = c.get(path, params=params)
        except httpx.HTTPError as e:
            raise ConnectorError(f"Traccar unreachable: {e}") from e
        if r.status_code in (401, 403):
            raise ConnectorError("Traccar rejected the credentials")
        if r.status_code >= 400:
            raise ConnectorError(f"Traccar error {r.status_code}")
        return r.json()

    def list_devices(self) -> list[DeviceInfo]:
        out = []
        for d in self._json("/api/devices") or []:
            cat = str(d.get("category") or "").lower()
            kind = {"tractor": "tractor", "truck": "truck", "car": "pickup", "pickup": "pickup", "person": "worker", "helicopter": "drone"}.get(cat, "tractor")
            out.append(DeviceInfo(external_id=str(d.get("id")), name=d.get("name") or d.get("uniqueId") or str(d.get("id")), kind=kind, model=d.get("model") or ""))
        return out

    def fetch_positions(self, external_id: str, since: datetime, until: datetime) -> list[Position]:
        rows = self._json("/api/positions", {"deviceId": external_id, "from": _iso(since), "to": _iso(until)}) or []
        out = []
        for r in rows:
            r = {**r, "deviceId": external_id, "speed_unit": "kn"}  # Traccar speeds are knots, hours in ms
            p = from_mapping(r, default_id=external_id, speed_unit="kn")
            if p and p.valid():
                p.engine_on = fbool((r.get("attributes") or {}).get("ignition"))
                out.append(p)
        return out


# ------------------------------------------------------------------ generic REST (also the base of the OAuth vendors)
class RestConnector(Connector):
    provider = "rest"
    label = "Other fleet API (REST)"
    kind = "pull"
    description = "Any telematics REST API: configure the URLs and JSON keys. Auth by API key header or bearer token."
    fields = [
        ("devices_url", "Devices URL", False, True, "https://api.example.com/v1/vehicles"),
        ("devices_list_key", "List key in the devices response (dotted, empty = root)", False, False, "data"),
        ("device_id_key", "Device id key", False, False, "id"),
        ("device_name_key", "Device name key", False, False, "name"),
        ("positions_url", "Positions URL ({device_id}, {from}, {to})", False, True, "https://api.example.com/v1/vehicles/{device_id}/positions?from={from}&to={to}"),
        ("positions_list_key", "List key in the positions response", False, False, "data"),
        ("lat_key", "Latitude key", False, False, "lat"),
        ("lon_key", "Longitude key", False, False, "lon"),
        ("ts_key", "Timestamp key", False, False, "timestamp"),
        ("speed_key", "Speed key", False, False, "speed"),
        ("speed_unit", "Speed unit (kmh, kn, mps, mph)", False, False, "kmh"),
        ("api_key_header", "API key header name", False, False, "Authorization"),
        ("api_key", "API key / bearer token", True, False, ""),
    ]
    oauth: dict | None = None  # {authorize, token, scope}
    accept = "application/json"

    def headers(self) -> dict:
        h = {"Accept": self.accept}
        tok = self.secrets.get("access_token")
        if tok:
            h["Authorization"] = f"Bearer {tok}"
        elif self.secrets.get("api_key"):
            name = self.config.get("api_key_header") or "Authorization"
            v = self.secrets["api_key"]
            h[name] = f"Bearer {v}" if name.lower() == "authorization" and " " not in v else v
        return h

    def _request(self, url: str) -> Any:
        if self.oauth:
            self.ensure_token()
        try:
            with httpx.Client(timeout=TIMEOUT, transport=_TRANSPORT.get(self.provider)) as c:
                r = c.get(url, headers=self.headers())
                if r.status_code == 401 and self.oauth and self.secrets.get("refresh_token"):
                    self.refresh()
                    r = c.get(url, headers=self.headers())
        except httpx.HTTPError as e:
            raise ConnectorError(f"{self.label} unreachable: {e}") from e
        if r.status_code in (401, 403):
            raise AuthRequired(f"{self.label} rejected the credentials — reconnect")
        if r.status_code >= 400:
            raise ConnectorError(f"{self.label} error {r.status_code}: {r.text[:200]}")
        return r.json()

    def _list(self, data: Any, key: str | None) -> list:
        v = _get(data, key)
        if isinstance(v, dict):
            for k in ("values", "items", "data", "results"):
                if isinstance(v.get(k), list):
                    return v[k]
        return v if isinstance(v, list) else []

    def list_devices(self) -> list[DeviceInfo]:
        url = self.config.get("devices_url")
        if not url:
            raise ConnectorError("Set the devices URL")
        out = []
        for d in self._list(self._request(url), self.config.get("devices_list_key")):
            did = _get(d, self.config.get("device_id_key") or "id")
            if did is None:
                continue
            out.append(
                DeviceInfo(
                    external_id=str(did),
                    name=str(_get(d, self.config.get("device_name_key") or "name") or did),
                    make=str(_get(d, "make.name") or _get(d, "make") or ""),
                    model=str(_get(d, "model.name") or _get(d, "model") or ""),
                )
            )
        return out

    def fetch_positions(self, external_id: str, since: datetime, until: datetime) -> list[Position]:
        tpl = self.config.get("positions_url")
        if not tpl:
            raise ConnectorError("Set the positions URL")
        url = tpl.replace("{device_id}", external_id).replace("{from}", _iso(since)).replace("{to}", _iso(until))
        unit = (self.config.get("speed_unit") or "kmh").lower()
        out = []
        for r in self._list(self._request(url), self.config.get("positions_list_key")):
            lat, lon = fnum(_get(r, self.config.get("lat_key") or "lat")), fnum(_get(r, self.config.get("lon_key") or "lon"))
            if lat is None or lon is None:
                p = from_mapping(r, default_id=external_id, speed_unit=unit)
            else:
                sp = fnum(_get(r, self.config.get("speed_key") or "speed"))
                p = Position(
                    external_id=external_id,
                    ts=parse_ts(_get(r, self.config.get("ts_key") or "timestamp")) or datetime.now(UTC),
                    lat=lat,
                    lon=lon,
                    speed_kmh=sp * SPEED.get(unit, 1.0) if sp is not None else None,
                    heading=fnum(first(r, "heading", "course", "bearing")),
                    fuel_pct=fnum(first(r, "fuel", "fuelLevel")),
                    engine_on=fbool(first(r, "ignition", "engine_on")),
                )
            if p and p.valid():
                p.external_id = external_id
                out.append(p)
        return out

    # ---- OAuth 2.0 (authorization code + refresh)
    def authorize_url(self, redirect_uri: str, state: str) -> str:
        assert self.oauth
        cid = self.config.get("client_id")
        if not cid:
            raise ConnectorError("Set the OAuth client id")
        q = {"response_type": "code", "client_id": cid, "redirect_uri": redirect_uri, "scope": self.config.get("scope") or self.oauth["scope"], "state": state}
        return f"{self.config.get('authorize_url') or self.oauth['authorize']}?{urlencode(q)}"

    def _token_call(self, data: dict) -> None:
        assert self.oauth
        try:
            with httpx.Client(timeout=TIMEOUT, transport=_TRANSPORT.get(self.provider)) as c:
                r = c.post(self.config.get("token_url") or self.oauth["token"], data=data, auth=(self.config.get("client_id", ""), self.secrets.get("client_secret", "")), headers={"Accept": "application/json"})
        except httpx.HTTPError as e:
            raise ConnectorError(f"{self.label} sign-in unreachable: {e}") from e
        if r.status_code >= 400:
            raise AuthRequired(f"{self.label} sign-in failed ({r.status_code}) — reconnect")
        t = r.json()
        self.secrets["access_token"] = t["access_token"]
        if t.get("refresh_token"):
            self.secrets["refresh_token"] = t["refresh_token"]
        self.secrets["expires_at"] = time.time() + float(t.get("expires_in") or 3600)

    def exchange_code(self, code: str, redirect_uri: str) -> None:
        self._token_call({"grant_type": "authorization_code", "code": code, "redirect_uri": redirect_uri})

    def refresh(self) -> None:
        if not self.secrets.get("refresh_token"):
            raise AuthRequired(f"Connect {self.label} first")
        self._token_call({"grant_type": "refresh_token", "refresh_token": self.secrets["refresh_token"]})

    def ensure_token(self) -> None:
        if not self.secrets.get("access_token"):
            raise AuthRequired(f"Connect {self.label} first")
        if float(self.secrets.get("expires_at") or 0) < time.time() + 60:
            self.refresh()


class JohnDeereConnector(RestConnector):
    can_send_files = True

    provider = "john_deere"
    label = "John Deere Operations Center"
    kind = "oauth"
    description = (
        "Machines and location history from John Deere Operations Center (JDLink). Needs an application on developer.deere.com (client id/secret) with the redirect URL shown below, and the organisation id."
    )
    fields = [
        ("client_id", "Application (client) id", False, True, ""),
        ("client_secret", "Client secret", True, True, ""),
        ("organization_id", "Operations Center organisation id", False, True, "123456"),
        ("api_base", "API base URL", False, False, "https://partnerapi.deere.com/platform"),
    ]
    oauth = {
        "authorize": "https://signin.johndeere.com/oauth2/aus78tnlaysMraFhC1t7/v1/authorize",
        "token": "https://signin.johndeere.com/oauth2/aus78tnlaysMraFhC1t7/v1/token",
        "scope": "ag1 ag2 eq1 files offline_access",
    }
    accept = "application/vnd.deere.axiom.v3+json"

    def _base(self) -> str:
        return (self.config.get("api_base") or "https://partnerapi.deere.com/platform").rstrip("/")

    def _orgs(self) -> list[str]:
        ids = [str(x) for x in self.config.get("organization_ids") or [] if x] or ([str(self.config["organization_id"])] if self.config.get("organization_id") else [])
        if not ids:
            raise ConnectorError("Choose the John Deere organisation in Integrations" if self.config.get("managed") else "Set the Operations Center organisation id")
        return ids

    def list_devices(self) -> list[DeviceInfo]:
        out = []
        for org in self._orgs():
            out += self._org_devices(org)
        return out

    def _org_devices(self, org: str) -> list[DeviceInfo]:
        out = []
        for m in self._list(self._request(f"{self._base()}/organizations/{org}/machines"), "values"):
            kind = str(_get(m, "equipmentType.name") or _get(m, "machineCategories.machineCategory.0.name") or "").lower()
            out.append(
                DeviceInfo(
                    external_id=str(m.get("id")),
                    name=m.get("name") or m.get("vin") or str(m.get("id")),
                    kind="combine" if "combine" in kind else "sprayer" if "spray" in kind else "tractor",
                    make=str(_get(m, "equipmentMake.name") or "John Deere"),
                    model=str(_get(m, "equipmentModel.name") or ""),
                )
            )
        return out

    def fetch_positions(self, external_id: str, since: datetime, until: datetime) -> list[Position]:
        url = f"{self._base()}/machines/{external_id}/locationHistory?startDate={_iso(since)}&endDate={_iso(until)}"
        out = []
        for v in self._list(self._request(url), "values"):
            pt = v.get("point") or {}
            p = Position(
                external_id=external_id,
                ts=parse_ts(v.get("eventTimestamp") or v.get("gpsFixTimestamp")) or datetime.now(UTC),
                lat=fnum(pt.get("lat")) or 0.0,
                lon=fnum(pt.get("lon")) or 0.0,
                altitude_m=fnum(_get(v, "altitude.value")),
            )
            if p.valid():
                out.append(p)
        return out

    def send_file(self, name: str, data: bytes) -> str:
        """Upload a file (ISOXML prescription zip) to the organisation's Files in Operations Center — from there it goes to the
        machines' displays by Wireless Data Transfer (or the operator downloads it in Data Manager). Returns the file id."""
        org = self._orgs()[0]
        self.ensure_token()
        jd_json = "application/vnd.deere.axiom.v3+json"

        def call(method: str, url: str, extra: dict, **kw) -> httpx.Response:
            with httpx.Client(timeout=httpx.Timeout(120, connect=15), transport=_TRANSPORT.get(self.provider)) as c:
                r = c.request(method, url, headers={**self.headers(), **extra}, **kw)
                if r.status_code == 401 and self.secrets.get("refresh_token"):
                    self.refresh()
                    r = c.request(method, url, headers={**self.headers(), **extra}, **kw)
                return r

        try:
            r = call("POST", f"{self._base()}/organizations/{org}/files", {"Content-Type": jd_json}, json={"name": name})
            if r.status_code == 403:
                raise AuthRequired("John Deere refused file access — reconnect to grant the 'files' permission")
            if r.status_code >= 400:
                raise ConnectorError(f"John Deere could not create the file ({r.status_code}): {r.text[:200]}")
            loc = r.headers.get("Location") or r.headers.get("location") or ""
            file_id = loc.rstrip("/").rsplit("/", 1)[-1] if loc else str((r.json() if r.content else {}).get("id") or "")
            if not file_id:
                raise ConnectorError("John Deere did not return a file id")
            u = call("PUT", f"{self._base()}/files/{file_id}", {"Content-Type": "application/zip"}, content=data)
            if u.status_code >= 400:
                raise ConnectorError(f"John Deere rejected the upload ({u.status_code}): {u.text[:200]}")
        except httpx.HTTPError as e:
            raise ConnectorError(f"{self.label} unreachable: {e}") from e
        return file_id

    # ---- field operations (harvest / application / seeding / tillage) → yield maps and operations
    can_import_field_ops = True

    def _get_raw(self, url: str, accept: str) -> httpx.Response:
        self.ensure_token()
        try:
            with httpx.Client(timeout=httpx.Timeout(120, connect=15), transport=_TRANSPORT.get(self.provider), follow_redirects=True) as c:
                r = c.get(url, headers={**self.headers(), "Accept": accept})
                if r.status_code == 401 and self.secrets.get("refresh_token"):
                    self.refresh()
                    r = c.get(url, headers={**self.headers(), "Accept": accept})
        except httpx.HTTPError as e:
            raise ConnectorError(f"{self.label} unreachable: {e}") from e
        if r.status_code == 403:
            raise AuthRequired("John Deere refused access to field data — reconnect to grant the production-data (ag2) permission")
        if r.status_code == 401:
            raise AuthRequired(f"{self.label} rejected the credentials — reconnect")
        return r

    def _pages(self, url: str) -> list[dict]:
        out: list[dict] = []
        for _ in range(50):  # pagination: links[rel=nextPage]
            data = self._request(url)
            out += [v for v in (data.get("values") or []) if isinstance(v, dict)]
            nxt = next((ln.get("uri") for ln in data.get("links") or [] if ln.get("rel") == "nextPage"), None)
            if not nxt:
                break
            url = nxt
        return out

    def list_field_operations(self, since: datetime, until: datetime) -> list[dict]:
        """Field operations of the organisation (per field, as the API exposes them), started in [since, until]."""
        org = self._orgs()[0]
        q = f"startDate={_iso(since)}&endDate={_iso(until)}"
        out = []
        for fld in self._pages(f"{self._base()}/organizations/{org}/fields"):
            fid = str(fld.get("id") or "")
            if not fid:
                continue
            for op in self._pages(f"{self._base()}/organizations/{org}/fields/{fid}/fieldOperations?{q}"):
                out.append(
                    {
                        "id": str(op.get("id")),
                        "type": str(op.get("fieldOperationType") or "").lower(),
                        "crop": str(op.get("cropName") or _get(op, "crop.name") or ""),
                        "start": parse_ts(op.get("startDate")),
                        "end": parse_ts(op.get("endDate")),
                        "provider_field": str(fld.get("name") or fid),
                        "provider_field_id": fid,
                    }
                )
        return [o for o in out if o["id"] and o["id"] != "None"]

    def field_operation_file(self, op_id: str) -> bytes | None:
        """Point shapefile (zip) of the operation; None while Operations Center is still preparing it (HTTP 202)."""
        r = self._get_raw(f"{self._base()}/fieldOps/{op_id}?shapeType=Point&resolution=EachSensor", "application/zip")
        if r.status_code == 202:
            return None
        if r.status_code >= 400:
            raise ConnectorError(f"John Deere could not export operation {op_id} ({r.status_code})")
        return r.content

    def field_operation_measurements(self, op_id: str) -> list[dict]:
        try:
            return [v for v in (self._request(f"{self._base()}/fieldOperations/{op_id}/measurementTypes").get("values") or []) if isinstance(v, dict)]
        except ConnectorError:
            return []


class TrimbleConnector(RestConnector):
    provider = "trimble"
    label = "Trimble Agriculture"
    kind = "oauth"
    description = "Vehicles and positions from Trimble Agriculture via Trimble Identity (OAuth 2.0). Ask Trimble for API access; set the vehicle and position endpoints of your Trimble API plan below."
    fields = [("client_id", "Application (client) id", False, True, ""), ("client_secret", "Client secret", True, True, ""), *[f for f in RestConnector.fields if f[0] not in ("api_key_header", "api_key")]]
    oauth = {"authorize": "https://id.trimble.com/oauth/authorize", "token": "https://id.trimble.com/oauth/token", "scope": "openid"}


# ------------------------------------------------------------------ files
def parse_track_file(filename: str, data: bytes, external_id: str) -> list[Position]:
    name = filename.lower()
    out: list[Position] = []
    if name.endswith(".gpx"):
        try:
            root = ET.fromstring(data)
        except ET.ParseError as e:
            raise ConnectorError("Invalid GPX file") from e
        for el in root.iter():
            if el.tag.endswith("}trkpt") or el.tag == "trkpt" or el.tag.endswith("}wpt"):
                ts = next((c.text for c in el if c.tag.endswith("time")), None)
                ele = next((c.text for c in el if c.tag.endswith("ele")), None)
                sp = next((c.text for c in el if c.tag.endswith("speed")), None)
                p = Position(
                    external_id=external_id,
                    ts=parse_ts(ts) or datetime.now(UTC),
                    lat=float(el.get("lat")),
                    lon=float(el.get("lon")),
                    altitude_m=fnum(ele),
                    speed_kmh=fnum(sp) * 3.6 if fnum(sp) is not None else None,
                )
                if p.valid():
                    out.append(p)
    elif name.endswith((".csv", ".txt")):
        text = data.decode("utf-8-sig", "ignore")
        try:
            dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t")
        except csv.Error:
            dialect = csv.excel
        for row in csv.DictReader(io.StringIO(text), dialect=dialect):
            row = {str(k).strip().lower(): v for k, v in row.items() if k}
            unit = "kmh"
            for k in list(row):
                if "speed" in k and ("mph" in k or "kn" in k or "m/s" in k):
                    unit = "mph" if "mph" in k else "kn" if "kn" in k else "mps"
                    row["speed"] = row[k]
            p = from_mapping(row, default_id=external_id, speed_unit=unit)
            if p and p.valid():
                p.external_id = external_id
                out.append(p)
    else:
        raise ConnectorError("Upload a GPX or CSV track (columns: latitude, longitude, time[, speed])")
    if not out:
        raise ConnectorError("No positions found in the file")
    return out


REGISTRY: dict[str, type[Connector]] = {c.provider: c for c in (PushConnector, TraccarConnector, JohnDeereConnector, TrimbleConnector, RestConnector)}
SECRET_KEYS = {"password", "token", "api_key", "client_secret", "access_token", "refresh_token"}

# tests swap in httpx.MockTransport per provider
_TRANSPORT: dict[str, httpx.BaseTransport] = {}
