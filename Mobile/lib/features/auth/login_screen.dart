import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/session.dart';
import '../../core/theme/tokens.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});
  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _email = TextEditingController();
  final _password = TextEditingController();
  String? _error;
  bool _busy = false;

  Future<void> _submit() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await context.read<Session>().login(_email.text.trim(), _password.text);
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Container(
        decoration: const BoxDecoration(
          gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [SyntraColors.navy950, SyntraColors.navy800]),
        ),
        child: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(24),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                const Text.rich(
                  TextSpan(children: [
                    TextSpan(text: 'Agro', style: TextStyle(color: Colors.white)),
                    TextSpan(text: 'Syntra', style: TextStyle(color: SyntraColors.green400)),
                  ]),
                  style: TextStyle(fontSize: 34, fontWeight: FontWeight.w800, letterSpacing: -1),
                ),
                const SizedBox(height: 8),
                const Text('Field app · scouting, sampling and satellite maps', style: TextStyle(color: Colors.white70)),
                const SizedBox(height: 32),
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(20),
                    child: Column(children: [
                      if (_error != null)
                        Padding(padding: const EdgeInsets.only(bottom: 12), child: Text(_error!, style: const TextStyle(color: SyntraColors.danger))),
                      TextField(controller: _email, keyboardType: TextInputType.emailAddress, autofillHints: const [AutofillHints.email], decoration: const InputDecoration(labelText: 'Email')),
                      const SizedBox(height: 12),
                      TextField(controller: _password, obscureText: true, autofillHints: const [AutofillHints.password], decoration: const InputDecoration(labelText: 'Password'), onSubmitted: (_) => _submit()),
                      const SizedBox(height: 20),
                      FilledButton(onPressed: _busy ? null : _submit, child: _busy ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)) : const Text('Sign in')),
                    ]),
                  ),
                ),
                const SizedBox(height: 16),
                const Text('No account? Create one at the AgroSyntra web app — the same login works here.', textAlign: TextAlign.center, style: TextStyle(color: Colors.white60, fontSize: 13)),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}
