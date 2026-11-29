import 'package:flutter/material.dart';
import '../../presentation/l10n/ui_strings.dart';
import '../../presentation/tv_theme.dart';
import '../../presentation/ui_controller.dart';
import '../../presentation/ui_projection.dart';
import '../../presentation/widgets/tv_widgets.dart';

class ConnectionPage extends StatefulWidget {
  const ConnectionPage({
    super.key,
    required this.configuration,
    required this.onSave,
    required this.onBack,
  });
  final ConfigurationUi configuration;
  final Future<void> Function(ConnectionDraft) onSave;
  final VoidCallback onBack;
  @override
  State<ConnectionPage> createState() => _ConnectionPageState();
}

class _ConnectionPageState extends State<ConnectionPage> {
  late final TextEditingController api;
  late final TextEditingController broker;
  late final TextEditingController username;
  final password = TextEditingController();
  CredentialEdit credentialEdit = CredentialEdit.preserve;
  Map<String, UiText> errors = {};
  bool obscure = true;
  bool pending = false;
  @override
  void initState() {
    super.initState();
    api = TextEditingController(text: widget.configuration.httpsApiBase);
    broker = TextEditingController(text: widget.configuration.wssBroker);
    username = TextEditingController(text: widget.configuration.mqttUsername);
  }

  @override
  void dispose() {
    api.dispose();
    broker.dispose();
    username.dispose();
    password.dispose();
    super.dispose();
  }

  Future<void> save() async {
    if (pending || widget.configuration.saving) return;
    final draft = ConnectionDraft(
      httpsApiBase: api.text.trim(),
      wssBroker: broker.text.trim(),
      mqttUsername:
          credentialEdit == CredentialEdit.clear ? '' : username.text.trim(),
      password: credentialEdit == CredentialEdit.replace ? password.text : '',
      credentialEdit: credentialEdit,
    );
    final validation = validateConfiguration(draft);
    setState(() => errors = validation);
    if (validation.isNotEmpty) return;
    setState(() => pending = true);
    try {
      await widget.onSave(draft);
    } finally {
      password.clear();
      if (mounted) setState(() => pending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final strings = UiStrings.of(context);
    final busy = pending || widget.configuration.saving;
    InputDecoration decoration(UiText key, String field) => InputDecoration(
      labelText: strings.text(key),
      errorText: errors[field] == null ? null : strings.text(errors[field]!),
      errorMaxLines: TvType.descriptionLines,
    );
    return Padding(
      padding: const EdgeInsets.all(TvTokens.pagePadding),
      child: Column(
        children: [
          PageHeading(
            title: strings.text(UiText.connectionSettings),
            onBack: widget.onBack,
          ),
          Expanded(
            child: ListView(
              children: [
                TextField(
                  key: const ValueKey('config-api'),
                  controller: api,
                  autofocus: true,
                  enabled: !busy,
                  keyboardType: TextInputType.url,
                  autocorrect: false,
                  enableSuggestions: false,
                  textInputAction: TextInputAction.next,
                  decoration: decoration(UiText.apiBase, 'httpsApiBase'),
                ),
                const SizedBox(height: TvSpace.group),
                TextField(
                  key: const ValueKey('config-broker'),
                  controller: broker,
                  enabled: !busy,
                  keyboardType: TextInputType.url,
                  autocorrect: false,
                  enableSuggestions: false,
                  textInputAction: TextInputAction.next,
                  decoration: decoration(UiText.broker, 'wssBroker'),
                ),
                const SizedBox(height: TvSpace.group),
                DropdownButtonFormField<CredentialEdit>(
                style: Theme.of(context).textTheme.bodyMedium!.copyWith(
                    fontSize: TvType.body,
                    height: TvType.lineHeight,
                    color: TvTokens.text,
                  ),
                  key: const ValueKey('config-credentials'),
                  value: credentialEdit,
                  isExpanded: true,
                  decoration: InputDecoration(
                    labelText: strings.text(UiText.credentials),
                  ),
                  items: [
                    for (final edit in CredentialEdit.values)
                      DropdownMenuItem(
                        value: edit,
                        child: Text(
                          strings.text(switch (edit) {
                            CredentialEdit.preserve =>
                              UiText.preserveCredentials,
                            CredentialEdit.replace => UiText.replaceCredentials,
                            CredentialEdit.clear => UiText.clearCredentials,
                          }),
                          maxLines: TvType.titleLines,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                  ],
                  onChanged:
                      busy
                          ? null
                          : (value) => setState(() {
                            credentialEdit = value!;
                            password.clear();
                            errors = {};
                          }),
                ),
                if (credentialEdit == CredentialEdit.replace) ...[
                  const SizedBox(height: TvSpace.group),
                  TextField(
                    key: const ValueKey('config-username'),
                    controller: username,
                    enabled: !busy,
                    autocorrect: false,
                    enableSuggestions: false,
                    textInputAction: TextInputAction.next,
                    decoration: decoration(UiText.mqttUsername, 'username'),
                  ),
                  const SizedBox(height: TvSpace.group),
                  TextField(
                    key: const ValueKey('config-password'),
                    controller: password,
                    enabled: !busy,
                    obscureText: obscure,
                    autocorrect: false,
                    enableSuggestions: false,
                    decoration: decoration(
                      UiText.mqttPassword,
                      'password',
                    ).copyWith(
                      suffixIcon: IconButton(
                        tooltip: strings.text(
                          obscure ? UiText.showPassword : UiText.hidePassword,
                        ),
                        onPressed: () => setState(() => obscure = !obscure),
                        icon: Icon(
                          obscure ? Icons.visibility : Icons.visibility_off,
                        ),
                      ),
                    ),
                  ),
                ],
                const SizedBox(height: TvSpace.group),
                if (widget.configuration.message != null)
                  StatusBlock(
                    message: strings.message(widget.configuration.message!),
                  ),
                Align(
                  alignment: Alignment.centerLeft,
                  child: FilledButton.icon(
                    key: const ValueKey('config-save'),
                    onPressed: busy ? null : save,
                    icon:
                        busy
                            ? const SizedBox(
                              width: TvLayout.inlineIndicator,
                              height: TvLayout.inlineIndicator,
                              child: CircularProgressIndicator(
                                strokeWidth: TvLayout.focusBorder,
                              ),
                            )
                            : const Icon(Icons.save_outlined),
                    label: Text(
                      strings.text(busy ? UiText.saving : UiText.save),
                    ),
                  ),
                ),
                const SizedBox(height: TvSpace.group),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
