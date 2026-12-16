import 'package:flutter/material.dart';
import '../../config/theme.dart';
import '../../services/supabase_service.dart';

class ChangePasscodeDialog extends StatefulWidget {
  const ChangePasscodeDialog({super.key});

  @override
  State<ChangePasscodeDialog> createState() => _ChangePasscodeDialogState();
}

class _ChangePasscodeDialogState extends State<ChangePasscodeDialog> {
  final _formKey = GlobalKey<FormState>();
  final _currentController = TextEditingController();
  final _newController = TextEditingController();
  final _confirmController = TextEditingController();
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _currentController.dispose();
    _newController.dispose();
    _confirmController.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_saving || !(_formKey.currentState?.validate() ?? false)) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await SupabaseService.instance.changeOwnerPasscode(
        currentPasscode: _currentController.text,
        newPasscode: _newController.text,
      );
      if (mounted) Navigator.of(context).pop(true);
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = 'Could not change the passcode. Check the current passcode and your connection.';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Change owner passcode'),
      content: Form(
        key: _formKey,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text('Enter your current passcode, then choose a new one with at least 8 characters.'),
              const SizedBox(height: 16),
              TextFormField(
                controller: _currentController,
                obscureText: true,
                autofillHints: const [AutofillHints.password],
                decoration: const InputDecoration(labelText: 'Current passcode'),
                validator: (value) => value == null || value.isEmpty ? 'Enter the current passcode' : null,
              ),
              const SizedBox(height: 12),
              TextFormField(
                controller: _newController,
                obscureText: true,
                decoration: const InputDecoration(labelText: 'New passcode'),
                validator: (value) => value == null || value.length < 8 ? 'Use at least 8 characters' : null,
              ),
              const SizedBox(height: 12),
              TextFormField(
                controller: _confirmController,
                obscureText: true,
                decoration: const InputDecoration(labelText: 'Confirm new passcode'),
                validator: (value) => value != _newController.text ? 'Passcodes do not match' : null,
                onFieldSubmitted: (_) => _save(),
              ),
              if (_error != null) ...[
                const SizedBox(height: 12),
                Text(_error!, style: const TextStyle(color: Colors.redAccent, fontSize: 13)),
              ],
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: _saving ? null : () => Navigator.of(context).pop(false),
          child: const Text('Cancel'),
        ),
        FilledButton(
          style: FilledButton.styleFrom(backgroundColor: AppTheme.primaryAmber),
          onPressed: _saving ? null : _save,
          child: _saving
              ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
              : const Text('Update passcode'),
        ),
      ],
    );
  }
}
