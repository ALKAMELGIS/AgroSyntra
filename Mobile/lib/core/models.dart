class Membership {
  Membership(this.orgId, this.orgName, this.role, this.permissions);
  final String orgId, orgName, role;
  final List<String> permissions;
  factory Membership.fromJson(Map<String, dynamic> j) =>
      Membership(j['org_id'], j['org_name'], j['role'], List<String>.from(j['permissions']));
}

class FieldItem {
  FieldItem({required this.id, required this.name, required this.areaHa, required this.geometry, required this.bbox, this.crop, this.latestNdvi});
  final String id, name;
  final double areaHa;
  final Map<String, dynamic> geometry;
  final List<double> bbox;
  final String? crop;
  final double? latestNdvi;

  factory FieldItem.fromJson(Map<String, dynamic> j) => FieldItem(
        id: j['id'],
        name: j['name'],
        areaHa: (j['area_ha'] as num).toDouble(),
        geometry: Map<String, dynamic>.from(j['geometry']),
        bbox: (j['bbox'] as List).map((e) => (e as num).toDouble()).toList(),
        crop: (j['crops'] as List).isNotEmpty ? j['crops'][0]['crop'] : null,
        latestNdvi: (j['latest_ndvi'] as num?)?.toDouble(),
      );
}

class Observation {
  Observation(this.id, this.date, this.index, this.mean, this.imageUrl, this.corners);
  final String id, date, index;
  final double? mean;
  final String? imageUrl;
  final List<List<double>>? corners;
  factory Observation.fromJson(Map<String, dynamic> j) => Observation(
        j['id'],
        j['date'],
        j['index'],
        (j['mean'] as num?)?.toDouble(),
        j['image_url'],
        (j['corners'] as List?)?.map((c) => (c as List).map((e) => (e as num).toDouble()).toList()).toList(),
      );
}

class Note {
  Note(this.id, this.lon, this.lat, this.color, this.category, this.subcategory, this.text, this.photos, this.createdAt);
  final String id, color, category, subcategory, text, createdAt;
  final double lon, lat;
  final List<String> photos;
  factory Note.fromJson(Map<String, dynamic> j) => Note(j['id'], (j['lon'] as num).toDouble(), (j['lat'] as num).toDouble(), j['color'],
      j['category'], j['subcategory'] ?? '', j['text'] ?? '', List<String>.from(j['photos']), j['created_at']);
}

class SamplePoint {
  SamplePoint(this.id, this.number, this.zone, this.lon, this.lat, this.status, this.results);
  final String id, status;
  final int number;
  final int? zone;
  final double lon, lat;
  final Map<String, dynamic> results;
  factory SamplePoint.fromJson(Map<String, dynamic> j) => SamplePoint(j['id'], j['number'], j['zone_class'], (j['lon'] as num).toDouble(),
      (j['lat'] as num).toDouble(), j['status'], Map<String, dynamic>.from(j['results'] ?? {}));
}
