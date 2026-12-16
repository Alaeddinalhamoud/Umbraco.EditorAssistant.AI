using System.Security.Cryptography;
using System.Text;
using EditorAssistant.AI.Umbraco.Models;
using EditorAssistant.AI.Umbraco.Services;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.FileProviders;
using Serilog;
using Xunit;

namespace EditorAssistant.AI.Umbraco.Tests;

public class SettingsStoreTests
{
    [Fact]
    public async Task IgnoresSettingsEncryptedWithAnotherKeyRingAndAllowsSavingNewSettings()
    {
        using var scope = new TempDirectory();
        var path = Path.Combine(scope.Path, "App_Data", "EditorAssistant.AI", "settings.json");
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        await File.WriteAllTextAsync(path, "encrypted-with-another-key-ring");

        var staleStore = new FileAISettingsStore(new TestEnvironment(scope.Path), new FakeProvider(canDecrypt: false), Log.Logger);

        Assert.Null(await staleStore.GetAsync(CancellationToken.None));

        await staleStore.SaveAsync(new SaveAISettingsRequest("OpenAI", "gpt-4o-mini", null, "new-api-key"), CancellationToken.None);

        var freshStore = new FileAISettingsStore(new TestEnvironment(scope.Path), new FakeProvider(canDecrypt: false), Log.Logger);
        var settings = await freshStore.GetAsync(CancellationToken.None);

        Assert.NotNull(settings);
        Assert.Equal("OpenAI", settings.Provider);
        Assert.Equal("new-api-key", settings.ApiKey);
    }

    [Fact]
    public async Task PersistsDataProtectionKeysWithSettingsSoNewInstancesCanDecrypt()
    {
        using var scope = new TempDirectory();
        var environment = new TestEnvironment(scope.Path);
        var store = new FileAISettingsStore(environment, new FakeProvider(canDecrypt: false), Log.Logger);

        await store.SaveAsync(new SaveAISettingsRequest("Ollama", "llama3.2", "http://localhost:11434", null, false, "Keep it concise."),
            CancellationToken.None);

        var keyDirectory = Path.Combine(scope.Path, "App_Data", "EditorAssistant.AI", "DataProtection-Keys");
        Assert.NotEmpty(Directory.GetFiles(keyDirectory));

        var settings = await new FileAISettingsStore(environment, new FakeProvider(canDecrypt: false), Log.Logger)
            .GetAsync(CancellationToken.None);

        Assert.NotNull(settings);
        Assert.Equal("Ollama", settings.Provider);
        Assert.Equal("llama3.2", settings.Model);
        Assert.False(settings.Enabled);
        Assert.Equal("Keep it concise.", settings.WritingGuidelines);
    }

    [Fact]
    public async Task MigratesSettingsEncryptedWithThePreviousHostKeyRing()
    {
        using var scope = new TempDirectory();
        var environment = new TestEnvironment(scope.Path);
        var path = Path.Combine(scope.Path, "App_Data", "EditorAssistant.AI", "settings.json");
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var legacyJson = """{"Provider":"OpenAI","Model":"gpt-4o-mini","Endpoint":null,"ApiKey":"existing-key","Enabled":true,"WritingGuidelines":null}""";
        await File.WriteAllTextAsync(path, new FakeProtector(canDecrypt: true).Protect(legacyJson));

        var migratedSettings = await new FileAISettingsStore(environment, new FakeProvider(canDecrypt: true), Log.Logger)
            .GetAsync(CancellationToken.None);

        Assert.NotNull(migratedSettings);
        Assert.Equal("existing-key", migratedSettings.ApiKey);

        var settingsAfterMigration = await new FileAISettingsStore(environment, new FakeProvider(canDecrypt: false), Log.Logger)
            .GetAsync(CancellationToken.None);

        Assert.NotNull(settingsAfterMigration);
        Assert.Equal("existing-key", settingsAfterMigration.ApiKey);
    }

    private sealed class TempDirectory : IDisposable
    {
        public string Path { get; } = System.IO.Path.Combine(System.IO.Path.GetTempPath(), $"editor-assistant-{Guid.NewGuid():N}");

        public TempDirectory() => Directory.CreateDirectory(Path);

        public void Dispose()
        {
            if (Directory.Exists(Path))
                Directory.Delete(Path, true);
        }
    }

    private sealed class TestEnvironment(string contentRootPath) : IWebHostEnvironment
    {
        public string ApplicationName { get; set; } = "Tests";
        public IFileProvider WebRootFileProvider { get; set; } = new NullFileProvider();
        public string WebRootPath { get; set; } = string.Empty;
        public string ContentRootPath { get; set; } = contentRootPath;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
        public string EnvironmentName { get; set; } = "Development";
    }

    private sealed class FakeProvider(bool canDecrypt) : IDataProtectionProvider
    {
        public IDataProtector CreateProtector(string purpose) => new FakeProtector(canDecrypt);
    }

    private sealed class FakeProtector(bool canDecrypt) : IDataProtector
    {
        private const string Prefix = "protected:";

        public byte[] Protect(byte[] plaintext) =>
            Encoding.UTF8.GetBytes(Prefix + Convert.ToBase64String(plaintext));

        public byte[] Unprotect(byte[] protectedData)
        {
            if (!canDecrypt)
                throw new CryptographicException("The key {6f89f4c7-8363-42d4-b5a0-f958397d4ef3} was not found in the key ring.");

            var value = Encoding.UTF8.GetString(protectedData);
            if (!value.StartsWith(Prefix, StringComparison.Ordinal))
                throw new CryptographicException("Invalid payload.");

            return Convert.FromBase64String(value[Prefix.Length..]);
        }

        public IDataProtector CreateProtector(string purpose) => this;
    }
}
