using EditorAssistant.AI.Umbraco.Controllers;
using EditorAssistant.AI.Umbraco.Models;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Hosting;
using Serilog;
using System.Security.Cryptography;
using System.Text.Json;

namespace EditorAssistant.AI.Umbraco.Services;

public sealed class FileAISettingsStore : IAISettingsStore
{
    private const string FileName = "settings.json";
    private const string Purpose = "EditorAssistant.AI.Settings.v1";
    private const string DataProtectionApplicationName = "EditorAssistant.AI";
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly IWebHostEnvironment _environment;
    private readonly IDataProtector _protector;
    private readonly IDataProtector? _legacyProtector;
    private readonly ILogger _logger;

    public FileAISettingsStore(IWebHostEnvironment environment, IDataProtectionProvider dataProtectionProvider, ILogger logger)
    {
        _environment = environment;
        _protector = CreatePersistentProtector(environment);
        _legacyProtector = dataProtectionProvider.CreateProtector(Purpose);
        _logger = logger;
    }

    private string SettingsDirectoryPath => Path.Combine(_environment.ContentRootPath, "App_Data", "EditorAssistant.AI");

    private string FilePath => Path.Combine(SettingsDirectoryPath, FileName);

    private static IDataProtector CreatePersistentProtector(IWebHostEnvironment environment)
    {
        var keysPath = Path.Combine(environment.ContentRootPath, "App_Data", "EditorAssistant.AI", "DataProtection-Keys");
        Directory.CreateDirectory(keysPath);

        // Use a dedicated key ring stored with the settings so that keys survive restarts,
        // deployments and moves between environments, without coupling to the host's key ring.
        var provider = DataProtectionProvider.Create(new DirectoryInfo(keysPath),
            builder => builder.SetApplicationName(DataProtectionApplicationName));

        return provider.CreateProtector(Purpose);
    }

    public async Task<AISettings?> GetAsync(CancellationToken cancellationToken)
    {
        try
        {
            await _gate.WaitAsync(cancellationToken);

            try
            {
                return await ReadCoreAsync(cancellationToken);
            }
            finally
            {
                _gate.Release();
            }
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            _logger.Information("Reading AI settings was cancelled.");
            throw;
        }
        catch (Exception exception)
        {
            _logger.Error(exception, "Failed to read AI settings from {SettingsPath}.", FilePath);
            throw;
        }
    }

    public async Task SaveAsync(SaveAISettingsRequest request, CancellationToken cancellationToken)
    {
        try
        {
            await _gate.WaitAsync(cancellationToken);

            try
            {
                var current = await ReadCoreAsync(cancellationToken);
                var apiKey = request.Provider.Equals("Ollama", StringComparison.OrdinalIgnoreCase)
                    ? string.Empty
                    : string.IsNullOrWhiteSpace(request.ApiKey) ? current?.ApiKey : request.ApiKey;

                AIAssistantController.ValidateRequest(request, apiKey);

                var settings = new AISettings(request.Provider, request.Model, request.Endpoint, apiKey!, request.Enabled, request.WritingGuidelines?.Trim());
              
                var json = JsonSerializer.Serialize(settings);
              
                var protectedValue = _protector.Protect(json);
              
                Directory.CreateDirectory(SettingsDirectoryPath);
              
                var temporaryPath = $"{FilePath}.{Guid.NewGuid():N}.tmp";
               
                try
                {
                    await File.WriteAllTextAsync(temporaryPath, protectedValue, cancellationToken);
                    File.Move(temporaryPath, FilePath, true);
                }
                finally
                {
                    if (File.Exists(temporaryPath))
                        File.Delete(temporaryPath);
                }
            }
            finally
            {
                _gate.Release();
            }
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            _logger.Information("Saving AI settings was cancelled for provider {Provider}.", request.Provider);
            throw;
        }
        catch (Exception exception)
        {
            _logger.Error(exception, "Failed to save AI settings for provider {Provider} and model {Model}.",
                request.Provider, request.Model);
            throw;
        }
    }

    private async Task<AISettings?> ReadCoreAsync(CancellationToken cancellationToken)
    {
        if (!File.Exists(FilePath))
            return null;

        var protectedValue = await File.ReadAllTextAsync(FilePath, cancellationToken);
        var json = await UnprotectAsync(protectedValue, cancellationToken);

        if (json is null)
            return null;

        try
        {
            return JsonSerializer.Deserialize<AISettings>(json);
        }
        catch (JsonException exception)
        {
            _logger.Warning(exception,
                "AI settings at {SettingsPath} contain invalid data and will be ignored. " +
                "Save the AI settings again in the Umbraco backoffice to replace the file.",
                FilePath);

            return null;
        }
    }

    private async Task<string?> UnprotectAsync(string protectedValue, CancellationToken cancellationToken)
    {
        try
        {
            return _protector.Unprotect(protectedValue);
        }
        catch (Exception exception) when (exception is CryptographicException or FormatException)
        {
            if (_legacyProtector is not null)
            {
                try
                {
                    var json = _legacyProtector.Unprotect(protectedValue);
                    await TryMigrateAsync(json, cancellationToken);

                    return json;
                }
                catch (Exception legacyException) when (legacyException is CryptographicException or FormatException)
                {
                    _logger.Warning(legacyException,
                        "AI settings at {SettingsPath} were encrypted with a different Data Protection key ring and will be ignored. " +
                        "Save the AI settings again in the Umbraco backoffice to replace the file.",
                        FilePath);

                    return null;
                }
            }

            _logger.Warning(exception,
                "AI settings at {SettingsPath} could not be decrypted and will be ignored. " +
                "Save the AI settings again in the Umbraco backoffice to replace the file.",
                FilePath);

            return null;
        }
    }

    private async Task TryMigrateAsync(string json, CancellationToken cancellationToken)
    {
        try
        {
            Directory.CreateDirectory(SettingsDirectoryPath);
            await File.WriteAllTextAsync(FilePath, _protector.Protect(json), cancellationToken);
            _logger.Information("Migrated AI settings at {SettingsPath} to the package Data Protection key ring.", FilePath);
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
        {
            _logger.Warning(exception,
                "AI settings at {SettingsPath} were read with the legacy Data Protection key ring but could not be rewritten.",
                FilePath);
        }
    }
}
