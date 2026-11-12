<?php
// This file is part of Moodle - http://moodle.org/
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program.  If not, see <http://www.gnu.org/licenses/>.

namespace local_kursassistent;

/**
 * Tests for the text field display names.
 *
 * @package    local_kursassistent
 * @category   test
 * @copyright  2026 Moodle in Niedersachsen e. V.
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 * @covers     \local_kursassistent\manager
 */
final class textfeld_test extends \advanced_testcase {
    /**
     * An embedded video without text is named after its provider.
     */
    public function test_video_ohne_text(): void {
        $this->resetAfterTest();
        $intro = '<iframe src="https://www.youtube.com/embed/abc"></iframe>';
        $art = manager::get_textfeld_art($intro);
        $this->assertSame('video', $art);
        $this->assertStringContainsString('YouTube', manager::get_textfeld_anzeigename('', $intro, $art));
    }

    /**
     * A plain text field is named after its text, shortened.
     */
    public function test_text_wird_gekuerzt(): void {
        $this->resetAfterTest();
        $intro = '<p>' . str_repeat('Wort ', 40) . '</p>';
        $this->assertSame('textfeld', manager::get_textfeld_art($intro));
        $name = manager::get_textfeld_anzeigename('', $intro, 'textfeld');
        $this->assertLessThanOrEqual(64, \core_text::strlen($name));
    }

    /**
     * An empty text field falls back to a generic label.
     */
    public function test_leer(): void {
        $this->resetAfterTest();
        $this->assertSame(
            get_string('textfeld_leer', 'local_kursassistent'),
            manager::get_textfeld_anzeigename('', '<p></p>', 'textfeld')
        );
    }
}
