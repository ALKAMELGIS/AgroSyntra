import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/services.dart' show rootBundle;
import 'package:image/image.dart' as img;
import 'package:tflite_flutter/tflite_flutter.dart';

/// One class and its probability.
class Pred {
  Pred(this.label, this.p);
  final String label;
  final double p;
  Map<String, dynamic> toJson() => {'label': label, 'p': p};
}

/// The plant-disease classifier (MobileNetV3-Small) on LiteRT, CPU only (XNNPACK), fully offline.
/// The model (assets/models/plant-mnv3s.tflite, NHWC float32 224×224×3, ImageNet-normalised) is the same network the web
/// and desktop apps run with ONNX Runtime; its output is calibrated probabilities over the classes in the labels file.
class PlantModel {
  PlantModel._(this._it, this.classes, this.mean, this.std);
  final Interpreter _it;
  final List<String> classes;
  final List<double> mean, std;
  static PlantModel? _one;

  static Future<PlantModel> load() async {
    if (_one != null) return _one!;
    final opts = InterpreterOptions()..threads = 2; // CPU; battery-friendly
    final it = await Interpreter.fromAsset('assets/models/plant-mnv3s.tflite', options: opts);
    final lab = jsonDecode(await rootBundle.loadString('assets/models/plant-mnv3s.labels.json')) as Map<String, dynamic>;
    _one = PlantModel._(it, (lab['classes'] as List).cast<String>(), (lab['mean'] as List).cast<num>().map((e) => e.toDouble()).toList(),
        (lab['std'] as List).cast<num>().map((e) => e.toDouble()).toList());
    return _one!;
  }

  /// Centre square crop (90 %) → 224 px → normalised → top 5, and the guard: ood ≥ 1 means the photo is unlike every
  /// leaf the model was trained on (another plant, or not a leaf) — then the app says "not sure" instead of a disease.
  (List<Pred>, double) classify(Uint8List bytes) {
    final src = img.bakeOrientation(img.decodeImage(bytes)!);
    final side = (src.width < src.height ? src.width : src.height) * 0.9;
    final crop = img.copyCrop(src, x: ((src.width - side) / 2).round(), y: ((src.height - side) / 2).round(), width: side.round(), height: side.round());
    final im = img.copyResize(crop, width: 224, height: 224, interpolation: img.Interpolation.linear);
    final input = List.generate(1, (_) => List.generate(224, (y) => List.generate(224, (x) {
          final px = im.getPixel(x, y);
          return [(px.r / 255 - mean[0]) / std[0], (px.g / 255 - mean[1]) / std[1], (px.b / 255 - mean[2]) / std[2]];
        })));
    final outs = _it.getOutputTensors();
    final pi = outs.indexWhere((t) => t.shape.last == classes.length);
    final probs = List.generate(1, (_) => List.filled(classes.length, 0.0));
    final ood = outs.length > 1 ? List.generate(1, (_) => outs[1 - pi].shape.length > 1 ? List.filled(1, 0.0) : 0.0) : null;
    _it.runForMultipleInputs([input], {pi: probs, if (ood != null) 1 - pi: ood});
    final preds = [for (var i = 0; i < classes.length; i++) Pred(classes[i], probs[0][i])]..sort((a, b) => b.p.compareTo(a.p));
    final o = ood == null ? 0.0 : (ood[0] is List ? (ood[0] as List)[0] as double : ood[0] as double);
    return (preds.take(5).toList(), o);
  }
}

/// "Tomato___Early_blight" → (Tomato, Early blight)
(String, String) parseLabel(String label) {
  final parts = label.split('___');
  final crop = parts[0].split('_(')[0].split(',')[0].replaceAll('_', ' ').trim();
  final cond = parts.length > 1 ? parts[1].replaceAll('_', ' ').trim() : 'unknown';
  return (crop, cond.isEmpty ? 'unknown' : cond);
}
