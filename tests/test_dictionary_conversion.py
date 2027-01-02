import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    "dictionary_conversion", Path(__file__).parents[1] / "scripts" / "dictionary_to_mdx.py")
converter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(converter)


class DictionaryConversionTests(unittest.TestCase):
    def test_unicode_senses_and_plain_text_are_preserved_safely(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "input.tab"
            source.write_text("读\tread <script>\\ncarefully\n读\tsecond sense\nStraße\tstreet\n", encoding="utf-8")
            output = root / "result"
            self.assertEqual(converter.convert(source, output, "My <dictionary>"), 2)
            text = (output / "dictionary.txt").read_text(encoding="utf-8")
            self.assertIn("读\n<p>read &lt;script&gt;<br>\ncarefully</p>\n<hr>\n<p>second sense</p>\n</>", text)
            self.assertIn("Straße\n<p>street</p>\n</>", text)
            self.assertEqual((output / "title.html").read_text(encoding="utf-8"), "My &lt;dictionary&gt;")
            with self.assertRaisesRegex(ValueError, "already exists"):
                converter.convert(source, output, "Title")

    def test_invalid_input_does_not_create_output(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "input.json"
            for content in ['[]', '{"bad\\nword":"definition"}', '{"word":123}', '{"word":""}', '{}']:
                source.write_text(content, encoding="utf-8")
                with self.assertRaises(ValueError):
                    converter.convert(source, root / "out", "Title")
                self.assertFalse((root / "out").exists())
            source.write_text('{"word":"<b>HTML</b>\\n</>"}', encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "delimiter"):
                converter.convert(source, root / "out", "Title", html_input=True)

    def test_packing_uses_argument_list_and_preserves_sources_on_failure(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "input.json"
            source.write_text('{"word":"meaning"}', encoding="utf-8")
            with patch.object(converter.shutil, "which", return_value=None):
                with self.assertRaisesRegex(ValueError, "not found"):
                    converter.convert(source, root / "missing", "Title", pack=True)
                self.assertFalse((root / "missing").exists())
            with patch.object(converter.shutil, "which", return_value="C:/Tools/mdict.exe"), patch.object(converter.subprocess, "run") as run:
                with self.assertRaisesRegex(RuntimeError, "without creating"):
                    converter.convert(source, root / "out", "Title", pack=True)
                arguments, options = run.call_args
                self.assertEqual(arguments[0][-3:], ["-a", "dictionary.txt", "dictionary.mdx"])
                self.assertNotIn("shell", options)
                self.assertTrue((root / "out" / "dictionary.txt").is_file())


if __name__ == "__main__":
    unittest.main()
